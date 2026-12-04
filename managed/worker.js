import { beginOAuth, exchangeOAuth, getForumRepository, getRepository, getViewer, GitHubRequestError, installationURL, listInstallations, listInstallationRepositories, refreshOAuth } from './github.js';
import { getPublicDiscussionNavigation } from './navigation.js';
import { executeForumMarkdown, executeForumOperation, ForumOperationError } from './operations.js';
import { homePage, page, privacyPage, setupPage, sourceUrl, escapeHtml } from './pages.js';
import { parseJson, positiveId, readBody, RequestError, requireWebhookSignature, requireWriteOrigin, returnPath, routeForum, shellBase } from './requests.js';
import { createManagedStore } from './store.js';
import { publisherRoute, withPublisherCredentials } from './publisher.js';

/** @typedef {Partial<import('./store.js').Environment> & import('./github.js').GitHubAppSettings & { SOURCE_URL?: string, PUBLIC_ORIGIN?: string, GITHUB_WEBHOOK_SECRET?: string, GITHUB_PUBLISHER?: string, GITHUB_PUBLISHER_APP_NAME?: string, PUBLISHER_BOOTSTRAP_KEY?: string, PUBLISHER_USE_SITE_SIGN_IN?: string, PUBLISHER_SITE_OWNER_ID?: string }} WorkerEnvironment */
/** @typedef {WorkerEnvironment & import('./store.js').Environment & { GITHUB_WEBHOOK_SECRET: string }} ConfiguredEnvironment */
/** @typedef {ReturnType<typeof createManagedStore>} Store */
/** @typedef {NonNullable<ReturnType<typeof routeForum>>} ForumRoute */
/** @typedef {{waitUntil: (task: Promise<unknown>) => void}} WorkerContext */
/** @typedef {{type: string, base64: string}} Asset */
/** @typedef {ReadonlySet<string>|readonly string[]} Operations */
/** @typedef {{ installation?: { id?: unknown }, action?: string, repositories_removed?: { id?: unknown }[], repositories_added?: { id?: unknown }[] }} WebhookPayload */

const stateCookie = '__Host-discussion-kit-state';
const sessionCookie = '__Host-discussion-kit-session';
const sessionSeconds = 30 * 24 * 60 * 60;
const decoder = new TextDecoder();

/** @param {Request} request @param {string} key */
function cookies(request, key) {
	const item = request.headers.get('Cookie')?.split(';').find((segment) => segment.trimStart().startsWith(`${key}=`));
	return item?.trim().slice(key.length + 1) ?? '';
}

/** @param {string} key @param {string} value @param {number} maxAge */
function cookie(key, value, maxAge) {
	return `${key}=${value}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Lax`;
}

/** @param {string} target @param {string[]} [setCookies] */
function redirect(target, setCookies = []) {
	const headers = new Headers({ Location: target, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
	for (const entry of setCookies) headers.append('Set-Cookie', entry);
	return new Response(null, { status: 303, headers });
}

/** @param {unknown} data @param {number} [status] @param {Record<string, string>} [extra] */
function json(data, status = 200, extra = {}) {
	return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra } });
}

/** @param {WorkerEnvironment} env @returns {env is ConfiguredEnvironment} */
function ready(env) {
	return Boolean(env.DB && env.SESSION_ENCRYPTION_KEYS && env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET && env.GITHUB_APP_SLUG && env.GITHUB_WEBHOOK_SECRET);
}

/** @param {import('./github.js').OAuthTokens} tokens */
function tokensFromGitHub(tokens) {
	const now = Date.now();
	return {
		accessToken: tokens.accessToken, refreshToken: tokens.refreshToken,
		accessExpiresAt: now + tokens.expiresIn * 1000, refreshExpiresAt: now + tokens.refreshExpiresIn * 1000
	};
}

/** @param {Request} request @param {ConfiguredEnvironment} env @param {Store} store */
async function session(request, env, store) {
	const id = cookies(request, sessionCookie);
	const current = await store.getSession(id);
	if (!current || current.accessExpiresAt > Date.now() + 15_000) return current;
	const lease = await store.acquireRefresh(id, current.version);
	if (!lease) {
		const updated = await store.getSession(id);
		if (updated && updated.accessExpiresAt > Date.now()) return updated;
		throw new RequestError(503, 'Sign-in is refreshing. Try again shortly.');
	}
	try {
		const tokens = tokensFromGitHub(await refreshOAuth(env, current.refreshToken));
		if (!await store.finishRefresh(id, lease, tokens)) return null;
		return { ...current, ...tokens };
	} catch (error) {
		if (error instanceof GitHubRequestError && error.status === 401) {
			await store.deleteSession(id);
			return null;
		}
		await store.releaseRefresh(id, lease);
		throw error;
	}
}

/** @param {Request} request @param {URL} url @param {ConfiguredEnvironment} env @param {Store} store @param {WorkerContext} [ctx] */
async function authorization(request, url, env, store, ctx) {
	switch (`${request.method} ${url.pathname}`) {
		case 'GET /auth/start': {
			const target = returnPath(url.searchParams.get('returnTo'), url.origin);
			const { url: github, state, verifier } = await beginOAuth(env, url.origin);
			await store.createOAuthState({ state, verifier, returnTo: target, intent: target.startsWith('/setup') ? 'setup' : 'forum' });
			return redirect(github, [cookie(stateCookie, state, 600)]);
		}
		case 'GET /auth/callback': {
			const state = url.searchParams.get('state');
			if (!state || state !== cookies(request, stateCookie)) throw new RequestError(400, 'This GitHub sign-in has expired. Start again from the forum.');
			const challenge = await store.consumeOAuthState(state);
			const code = url.searchParams.get('code');
			if (!challenge || !code) throw new RequestError(400, 'GitHub sign-in was canceled or expired. Start again.');
			const tokens = tokensFromGitHub(await exchangeOAuth(env, url.origin, code, challenge.verifier));
			const { id: userId, ...viewer } = await getViewer(tokens.accessToken);
			const id = await store.createSession({ userId, ...viewer, ...tokens });
			await store.deleteSession(cookies(request, sessionCookie));
			ctx?.waitUntil(store.cleanup().catch(() => {}));
			return redirect(returnPath(challenge.returnTo, url.origin), [cookie(sessionCookie, id, sessionSeconds), cookie(stateCookie, '', 0)]);
		}
		case 'GET /auth/session': {
			const current = await session(request, env, store);
			const viewer = current ? { login: current.login, name: current.name, avatarUrl: current.avatarUrl, url: current.url } : null;
			return json({ viewer });
		}
		case 'POST /auth/sign-out': {
			requireWriteOrigin(request, url.origin);
			await store.deleteSession(cookies(request, sessionCookie));
			return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store', 'Set-Cookie': cookie(sessionCookie, '', 0) } });
		}
		default: throw new RequestError(405, 'This operation is unavailable.');
	}
}

/** @param {Request} request @param {URL} url @param {ConfiguredEnvironment} env @param {Store} store */
async function setup(request, url, env, store) {
	const current = await session(request, env, store);
	if (!current) return redirect(`/auth/start?${new URLSearchParams({ returnTo: `${url.pathname}${url.search}` })}`);
	const token = current.accessToken;
	if (request.method === 'POST') {
		requireWriteOrigin(request, url.origin);
		if (!request.headers.get('Content-Type')?.startsWith('application/x-www-form-urlencoded')) throw new RequestError(415, 'Choose a repository in the setup form.');
		const values = new URLSearchParams(decoder.decode(await readBody(request, 2048)));
		const installationId = positiveId(values.get('installationId'));
		const repositoryId = positiveId(values.get('repositoryId'));
		if (!installationId || !repositoryId) throw new RequestError(400, 'Choose an installation and repository.');
		const repo = await getForumRepository(token, installationId, repositoryId, { requireAdmin: true });
		if (repo.private || !repo.hasDiscussions || !repo.nodeId) throw new RequestError(403, 'Choose a public repository with Discussions enabled.');
		const saved = await store.putForum({ installationId, repositoryId, nodeId: repo.nodeId, owner: repo.owner, repo: repo.name });
		if (!saved) throw new RequestError(409, 'This repository could not be connected. Check its GitHub App access.');
		return redirect(`/f/${repo.owner}/${repo.name}/`);
	}
	if (request.method !== 'GET') throw new RequestError(405, 'This operation is unavailable.');
	const installations = await listInstallations(token);
	const selected = positiveId(url.searchParams.get('installation_id'));
	if (selected && !installations.some(({ id }) => id === selected)) throw new RequestError(403, 'This GitHub installation is unavailable to your account.');
	const all = selected ? await listInstallationRepositories(token, selected) : [];
	const repos = all.filter((repo) => !repo.private && repo.hasDiscussions !== false && repo.canAdminister);
	return setupPage(env, current.login, installations, selected, repos);
}

/** @param {Request} request @param {ConfiguredEnvironment} env @param {Store} store */
async function webhook(request, env, store) {
	if (request.method !== 'POST') throw new RequestError(405, 'This operation is unavailable.');
	const bytes = await readBody(request, 1024 * 1024);
	await requireWebhookSignature(request, bytes, env.GITHUB_WEBHOOK_SECRET);
	const event = request.headers.get('x-github-event');
	if (event === 'ping') return json({ ok: true });
	const payload = /** @type {WebhookPayload|null} */ (parseJson(bytes));
	const id = positiveId(payload?.installation?.id);
	if (!payload || !id) throw new RequestError(400, 'GitHub did not identify the installation.');
	if (event === 'installation') {
		if (payload.action === 'deleted') await store.disableInstallation(id);
		if (payload.action === 'suspend') await store.suspendInstallation(id);
		if (payload.action === 'unsuspend') await store.resumeInstallation(id);
	}
	if (event === 'installation_repositories') {
		for (const repository of payload.repositories_removed ?? []) {
			const repoId = positiveId(repository.id);
			if (repoId) await store.disableRepository(id, repoId);
		}
		for (const repository of payload.repositories_added ?? []) {
			const repoId = positiveId(repository.id);
			if (repoId) await store.enableRepository(id, repoId);
		}
	}
	return json({ ok: true });
}

/** @param {Asset} asset @param {string} path @param {boolean} [head] */
function serveAsset(asset, path, head = false) {
	const data = head ? null : Uint8Array.from(atob(asset.base64), (char) => char.charCodeAt(0));
	return new Response(data, { headers: {
		'Content-Type': asset.type,
		'Cache-Control': path.startsWith('/_app/immutable/') ? 'public, max-age=31536000, immutable' : 'no-cache',
		'X-Content-Type-Options': 'nosniff'
	} });
}

/** @param {string} shell @param {ForumRoute} route @param {import('./store.js').ForumRecord} record @param {WorkerEnvironment} env @param {boolean} [head] */
function serveForum(shell, route, record, env, head = false) {
	const nonce = crypto.randomUUID().replaceAll('-', '');
	const payload = JSON.stringify({ owner: record.owner, repo: record.repo, basePath: route.basePath, sourceUrl: sourceUrl(env) }).replaceAll('<', '\\u003c');
	const body = shell.replaceAll(shellBase, route.basePath).replaceAll('<script>', `<script nonce="${nonce}">`)
		.replace('</head>', `<script type="application/json" id="managed-forum" nonce="${nonce}">${payload}</script></head>`);
	return new Response(head ? null : body, { headers: {
		'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'strict-origin-when-cross-origin',
		'X-Content-Type-Options': 'nosniff',
		'Content-Security-Policy': `default-src 'none'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`
	} });
}

/** @param {Request} request @param {URL} url @param {ConfiguredEnvironment} env @param {Store} store @param {import('./store.js').ForumRecord} forum @param {'/api/graphql'|'/api/markdown'} operation @param {Operations} operations */
async function forumApi(request, url, env, store, forum, operation, operations) {
	if (request.method !== 'POST') throw new RequestError(405, 'This operation is unavailable.');
	requireWriteOrigin(request, url.origin);
	const current = await session(request, env, store);
	if (!current) throw new RequestError(401, 'Sign in with GitHub to continue.');
	const token = current.accessToken;
	const repository = await getRepository(token, forum.repositoryId);
	if (repository.private || !repository.hasDiscussions || repository.nodeId !== forum.nodeId ||
		`${repository.owner}/${repository.name}`.toLowerCase() !== `${forum.owner}/${forum.repo}`.toLowerCase()) {
		throw new RequestError(409, 'This repository changed. A repository admin can reconnect it.');
	}
	const body = parseJson(await readBody(request));
	if (operation === '/api/graphql') return json(await executeForumOperation({ token, forum, body, operations }));
	const markdown = await executeForumMarkdown({ token, forum, body });
	return new Response(markdown, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

/** @param {{ assets: Record<string, Asset>, shell: string, operations: Operations }} build */
export function createWorker({ assets, shell, operations }) {
	return {
		/** @param {Request} request @param {WorkerEnvironment} env @param {WorkerContext} [ctx] */
		async fetch(request, env, ctx) {
			const url = new URL(request.url);
			const route = routeForum(url.pathname);
			const api = url.pathname.startsWith('/auth/') || Boolean(route?.suffix.startsWith('/api/'));
			try {
				if (env.PUBLIC_ORIGIN && env.PUBLIC_ORIGIN !== url.origin) throw new RequestError(404, 'Forum address not found.');
				if (url.pathname === '/privacy' && request.method === 'GET') return privacyPage(env);
				if (route && (request.method === 'GET' || request.method === 'HEAD') && Object.hasOwn(assets, route.suffix)) {
					return serveAsset(assets[route.suffix], route.suffix, request.method === 'HEAD');
				}
				const store = env.DB && env.SESSION_ENCRYPTION_KEYS
					? createManagedStore({ DB: env.DB, SESSION_ENCRYPTION_KEYS: env.SESSION_ENCRYPTION_KEYS }) : null;
				if (store && (url.pathname === '/publisher' || url.pathname === '/publisher/complete')) {
					return await publisherRoute({ request, url, env, store });
				}
				const configured = store ? await withPublisherCredentials(env, store) : env;
				if (url.pathname === '/health' && request.method === 'GET') return json({ ready: ready(configured) });
				if (url.pathname === '/' && request.method === 'GET') return homePage(configured, ready(configured) ? installationURL(configured) : null);
				if (!store || !ready(configured)) throw new RequestError(503, 'This forum service is still being connected to GitHub.');
				if (url.pathname === '/github/webhook') return await webhook(request, configured, store);
				if (url.pathname.startsWith('/auth/')) return await authorization(request, url, configured, store, ctx);
				if (url.pathname === '/setup') return await setup(request, url, configured, store);
				const forum = route && await store.getForum(route.owner, route.repo);
				if (!route || !forum) throw new RequestError(404, 'Forum not found.');
				if (route.suffix === '/api/graphql' || route.suffix === '/api/markdown') {
					return await forumApi(request, url, configured, store, forum, route.suffix, operations);
				}
				if (route.suffix === '/discussion-navigation.json' && request.method === 'GET') {
					return Response.json(await getPublicDiscussionNavigation(forum), { headers: { 'Cache-Control': 'public, max-age=900' } });
				}
				if (!['GET', 'HEAD'].includes(request.method) || route.suffix.startsWith('/api/') || route.suffix.startsWith('/_app/')) {
					throw new RequestError(404, 'This forum page does not exist.');
				}
				return serveForum(shell, route, forum, configured, request.method === 'HEAD');
			} catch (error) {
				const known = error instanceof RequestError || error instanceof GitHubRequestError || error instanceof ForumOperationError;
				const status = known ? error.status : 500;
				const message = known ? error.message : 'The forum could not complete this request.';
				if (api && url.pathname !== '/auth/callback' && url.pathname !== '/auth/start') {
					const retryAfter = error instanceof GitHubRequestError ? error.retryAfter : null;
					return json({ error: message }, status, retryAfter ? { 'Retry-After': `${retryAfter}` } : {});
				}
				return page(env, status === 404 ? 'Forum not found' : 'Unable to continue', `<p>${escapeHtml(message)}</p><a href="/">Back to Discussion Kit Forums</a>`, status);
			}
		},
		/** @param {unknown} _event @param {WorkerEnvironment} env */
		async scheduled(_event, env) {
			if (env.DB && env.SESSION_ENCRYPTION_KEYS) await createManagedStore({ DB: env.DB, SESSION_ENCRYPTION_KEYS: env.SESSION_ENCRYPTION_KEYS }).cleanup();
		}
	};
}
