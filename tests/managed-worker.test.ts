// @vitest-environment node
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executeForumOperation } from '../managed/operations.js';
import { createManagedStore } from '../managed/store.js';
import { createWorker } from '../managed/worker.js';
import { managedDatabase } from './fixtures/managed-d1';

vi.mock('../managed/navigation.js', () => ({ getPublicDiscussionNavigation: async () => null }));
vi.mock('../managed/operations.js', () => ({
	executeForumOperation: vi.fn(async () => ({ data: { ok: true } })),
	executeForumMarkdown: vi.fn(async () => '<p>Preview</p>'),
	ForumOperationError: class extends Error {}
}));

const origin = 'https://discussion-kit.example';
const startTime = Date.UTC(2026, 11, 4, 3);
const source = 'https://github.com/example/discussion-kit/tree/ab123';
const access = 'ghu_example_route_user';
const refresh = 'ghr_example_route_refresh';
const nextAccess = 'ghu_refreshed_route_user';
const nextRefresh = 'ghr_refreshed_route_refresh';
const stateName = '__Host-discussion-kit-state';
const sessionName = '__Host-discussion-kit-session';
const publisherStateName = '__Host-discussion-kit-publisher';
const installationId = 601;
const webhookSecret = 'route-test-hook-secret';
const canonicalBase = '/f/ExampleOrg/Public-Project';
const shellMarker = '/__discussion_kit_forum__';
const shell = `<!doctype html><html><head><link href="${shellMarker}/_app/immutable/example.js"></head><body><script>const base=${JSON.stringify(shellMarker)};</script></body></html>`;
const assets = {
	'/_app/immutable/example.js': { type: 'text/javascript', base64: Buffer.from('export const value = "unchanged";').toString('base64') }
};
const operations = ['query ($owner: String!, $repo: String!) { repository(owner: $owner, name: $repo) { id } }'];
const registration = {
	owner: { login: 'ExampleOrg', type: 'Organization' }, external_url: `${origin}/`, public: true,
	permissions: { discussions: 'write', metadata: 'read' }, client_id: 'Iv_registered_publisher',
	client_secret: 'fixture_registered_client_secret', webhook_secret: 'fixture_registered_hook_secret',
	slug: 'discussion-kit-publisher-fixture', pem: 'ignored_fixture_app_private_key'
};

const repositories = {
	71: { id: 71, node_id: 'R_PUBLIC', owner: { login: 'ExampleOrg' }, name: 'Public-Project', private: false, has_discussions: true, permissions: { admin: true } },
	72: { id: 72, node_id: 'R_TEAM', owner: { login: 'ExampleOrg' }, name: 'Team-Project', private: false, has_discussions: true, permissions: { admin: false } },
	73: { id: 73, node_id: 'R_PRIVATE', owner: { login: 'ExampleOrg' }, name: 'Private-Project', private: true, has_discussions: true, permissions: { admin: true } },
	74: { id: 74, node_id: 'R_DISABLED', owner: { login: 'ExampleOrg' }, name: 'Disabled-Project', private: false, has_discussions: false, permissions: { admin: true } },
	75: { id: 75, node_id: 'R_EXTERNAL', owner: { login: 'ExternalOrg' }, name: 'Other-Project', private: false, has_discussions: true, permissions: { admin: true } }
};

function cookiePair(response: Response, name: string) {
	return response.headers.getSetCookie().find((cookie) => cookie.startsWith(`${name}=`))?.split(';')[0];
}

function routeFixture() {
	const env = {
		PUBLIC_ORIGIN: origin,
		SOURCE_URL: source,
		GITHUB_CLIENT_ID: 'Iv_route_tests',
		GITHUB_CLIENT_SECRET: 'fixture-app-secret',
		GITHUB_APP_SLUG: 'discussion-kit-preview',
		GITHUB_WEBHOOK_SECRET: webhookSecret,
		SESSION_ENCRYPTION_KEYS: JSON.stringify({ current: 'v1', keys: { v1: randomBytes(32).toString('base64url') } })
	};
	const { db, DB } = managedDatabase();
	const configured = { ...env, DB };
	const pending: Promise<unknown>[] = [];
	const worker = createWorker({ assets, shell, operations });
	const store = createManagedStore(configured);
	const exchanges: URLSearchParams[] = [];
	const requested: URL[] = [];
	let changedRepository = repositories[71];
	const mock = vi.fn(async (input: string, init?: RequestInit) => {
		const url = new URL(input);
		requested.push(url);
		if (url.href === 'https://github.com/login/oauth/access_token' && init?.method === 'POST') {
			const body = new URLSearchParams(String(init.body));
			exchanges.push(body);
			const refreshed = body.get('grant_type') === 'refresh_token';
			return Response.json({
				access_token: refreshed ? nextAccess : access,
				refresh_token: refreshed ? nextRefresh : refresh,
				expires_in: 3600,
				refresh_token_expires_in: 86_400
			});
		}
		if (url.href === 'https://api.github.com/app-manifests/confirmed-conversion/conversions' && init?.method === 'POST') {
			return Response.json(registration, { status: 201 });
		}
		if (url.origin !== 'https://api.github.com' || ![access, nextAccess].some((token) =>
			new Headers(init?.headers).get('Authorization') === `Bearer ${token}`)) {
			throw new Error('Unexpected external request.');
		}
		switch (url.pathname) {
			case '/user': return Response.json({ id: 31, login: 'forum-admin', name: 'Forum Admin' });
			case '/user/installations': return Response.json({ installations: [{ id: installationId, account: { login: 'ExampleOrg' } }] });
			case `/user/installations/${installationId}/repositories`: return Response.json({ repositories: [repositories[71], repositories[72], repositories[73], repositories[74]] });
			case '/repositories/71': return Response.json(changedRepository);
			default: {
				const repo = /\/repositories\/(\d+)$/.exec(url.pathname)?.[1];
				if (repo && Object.hasOwn(repositories, repo)) return Response.json(repositories[Number(repo) as keyof typeof repositories]);
				return new Response(null, { status: 404 });
			}
		}
	});
	vi.stubGlobal('fetch', mock);
	return {
		store, exchanges, requested,
		publisherEnv: { ...configured, GITHUB_CLIENT_ID: undefined, GITHUB_CLIENT_SECRET: undefined,
			GITHUB_APP_SLUG: undefined, GITHUB_WEBHOOK_SECRET: undefined, GITHUB_PUBLISHER: 'ExampleOrg',
			PUBLISHER_USE_SITE_SIGN_IN: '1', PUBLISHER_SITE_OWNER_ID: 'authenticated-site-owner' },
		setRepository(update: Partial<typeof changedRepository>) { changedRepository = { ...changedRepository, ...update }; },
		request(path: string, init?: RequestInit, setup: Partial<typeof configured> = configured) {
			return worker.fetch(new Request(new URL(path, origin), init), setup, { waitUntil: (task: Promise<unknown>) => pending.push(task) });
		},
		async dispose() {
			await Promise.all(pending);
			db.close();
		}
	};
}

type WorkerFixture = ReturnType<typeof routeFixture>;

async function begin(fixture: WorkerFixture, returnTo = canonicalBase + '/d/3?focus=comment#reply') {
	const response = await fixture.request('/auth/start?' + new URLSearchParams({ returnTo }));
	expect(response.status).toBe(303);
	const oauth = new URL(response.headers.get('Location')!);
	const stateCookie = cookiePair(response, stateName)!;
	return { response, oauth, stateCookie, callback: '/auth/callback?' + new URLSearchParams({ code: 'route_test_code', state: oauth.searchParams.get('state')! }) };
}

async function signIn(fixture: WorkerFixture) {
	const { callback, stateCookie } = await begin(fixture);
	const response = await fixture.request(callback, { headers: { Cookie: stateCookie } });
	expect(response.status).toBe(303);
	return cookiePair(response, sessionName)!;
}

function setupRequest(cookie: string, id: number, installation = installationId, sourceOrigin = origin) {
	return {
		method: 'POST',
		headers: { Origin: sourceOrigin, Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({ repositoryId: String(id), installationId: String(installation) })
	};
}

function hook(event: string, payload: unknown, secret = webhookSecret) {
	const body = JSON.stringify(payload);
	const signature = createHmac('sha256', secret).update(body).digest('hex');
	return { method: 'POST', headers: { 'X-Github-Event': event, 'X-Hub-Signature-256': `sha256=${signature}` }, body };
}

describe('hosted forum Worker routes', () => {
	let fixture: WorkerFixture;
	beforeEach(() => {
		vi.setSystemTime(startTime);
		fixture = routeFixture();
		vi.mocked(executeForumOperation).mockClear();
	});
	afterEach(async () => {
		await fixture.dispose();
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it('serves public setup information before credentials are configured and checks its configured origin', async () => {
		const preconfig = await fixture.request('/health', undefined, {});
		await expect(preconfig.json()).resolves.toEqual({ ready: false });
		await expect((await fixture.request('/health')).json()).resolves.toEqual({ ready: true });
		expect((await fixture.request('/auth/start', undefined, {})).status).toBe(503);
		expect(await (await fixture.request('/', undefined, {})).text()).toContain('Self-host the forum');
		expect(await (await fixture.request('/privacy', undefined, {})).text()).toContain('session credentials');
		expect((await fixture.request('https://foreign.example/health')).status).toBe(404);
		expect(fixture.requested).toHaveLength(0);
	});

	it('enrolls a GitHub App once through the private publisher and supplies stored credentials to normal Worker routes', async () => {
		const env = fixture.publisherEnv;
		const owner = { Origin: origin, 'oai-authenticated-user-id': 'authenticated-site-owner' };
		await expect((await fixture.request('/health', undefined, env)).json()).resolves.toEqual({ ready: false });
		expect((await fixture.request('/publisher', undefined, env)).status).toBe(404);
		const start = await fixture.request('/publisher', { method: 'POST', headers: owner }, env);
		expect(start.status).toBe(200);
		const cookie = cookiePair(start, publisherStateName)!;
		const state = cookie.split('=')[1];
		const path = '/publisher/complete?' + new URLSearchParams({ state, code: 'confirmed-conversion' });
		const otherVisitor = { Cookie: cookie, 'oai-authenticated-user-id': 'different-authenticated-site-user' };
		expect((await fixture.request(path, { headers: otherVisitor }, env)).status).toBe(404);
		expect(fixture.requested).toHaveLength(0);
		const complete = await fixture.request(path, { headers: { ...owner, Cookie: cookie } }, env);
		expect(complete.status).toBe(303);
		expect(complete.headers.get('Location')).toBe('/');
		const stored = await fixture.store.getAppCredentials();
		expect(stored).toEqual({ GITHUB_CLIENT_ID: registration.client_id, GITHUB_CLIENT_SECRET: registration.client_secret,
			GITHUB_APP_SLUG: registration.slug, GITHUB_WEBHOOK_SECRET: registration.webhook_secret });
		await expect((await fixture.request('/health', undefined, env)).json()).resolves.toEqual({ ready: true });
		const appHome = await (await fixture.request('/', undefined, env)).text();
		expect(appHome).toContain(`https://github.com/apps/${registration.slug}/installations/new`);
		for (const secret of [registration.client_secret, registration.webhook_secret, registration.pem]) expect(appHome).not.toContain(secret);
		expect((await fixture.request(path, { headers: { ...owner, Cookie: cookie } }, env)).status).toBe(404);
		const login = await fixture.request('/auth/start', undefined, env);
		expect(new URL(login.headers.get('Location')!).searchParams.get('client_id')).toBe(registration.client_id);
	});

	it('binds the OAuth state to the browser once and sends only an opaque session cookie', async () => {
		const { response, oauth, callback, stateCookie } = await begin(fixture);
		expect(oauth.origin).toBe('https://github.com');
		expect(oauth.searchParams.get('redirect_uri')).toBe(`${origin}/auth/callback`);
		expect(oauth.searchParams.get('code_challenge_method')).toBe('S256');
		expect(response.headers.getSetCookie()[0]).toMatch(/Path=\/; Max-Age=600; Secure; HttpOnly; SameSite=Lax/);
		expect((await fixture.request(callback)).status).toBe(400);
		expect((await fixture.request(callback, { headers: { Cookie: `${stateName}=unrelated` } })).status).toBe(400);
		expect(fixture.exchanges).toHaveLength(0);
		const completed = await fixture.request(callback, { headers: { Cookie: stateCookie } });
		expect(completed.status).toBe(303);
		expect(completed.headers.get('Location')).toBe(canonicalBase + '/d/3?focus=comment#reply');
		const sessionCookie = cookiePair(completed, sessionName)!;
		expect(sessionCookie.split('=')[1]).toMatch(/^[\w-]{43}$/);
		for (const secret of [access, refresh, 'fixture-app-secret']) expect(JSON.stringify([...completed.headers])).not.toContain(secret);
		expect(completed.headers.getSetCookie().find((cookie) => cookie.startsWith(`${stateName}=`))).toContain('Max-Age=0');
		const verifier = fixture.exchanges[0].get('code_verifier')!;
		expect(createHash('sha256').update(verifier).digest('base64url')).toBe(oauth.searchParams.get('code_challenge'));
		expect((await fixture.request(callback, { headers: { Cookie: stateCookie } })).status).toBe(400);
		expect(fixture.exchanges).toHaveLength(1);

		const headers = { Cookie: sessionCookie };
		const viewer = { login: 'forum-admin', name: 'Forum Admin', avatarUrl: 'https://avatars.githubusercontent.com/u/31', url: 'https://github.com/forum-admin' };
		const endpoint = await fixture.request('/auth/session', { headers });
		expect(endpoint.headers.get('Cache-Control')).toBe('no-store');
		await expect(endpoint.json()).resolves.toEqual({ viewer });
		expect((await fixture.request('/auth/sign-out', { method: 'POST', headers: { ...headers, Origin: 'https://foreign.example' } })).status).toBe(403);
		await expect((await fixture.request('/auth/session', { headers })).json()).resolves.toEqual({ viewer });
		const signedOut = await fixture.request('/auth/sign-out', { method: 'POST', headers: { ...headers, Origin: origin } });
		expect(signedOut.status).toBe(204);
		expect(signedOut.headers.getSetCookie()[0]).toContain('Max-Age=0');
		await expect((await fixture.request('/auth/session', { headers })).json()).resolves.toEqual({ viewer: null });
	});

	it('normalizes external OAuth destinations and refreshes expired user credentials on the server', async () => {
		const { oauth, callback, stateCookie } = await begin(fixture, '//foreign.example/continue');
		expect(oauth.searchParams.get('redirect_uri')).toBe(`${origin}/auth/callback`);
		const completed = await fixture.request(callback, { headers: { Cookie: stateCookie } });
		expect(completed.headers.get('Location')).toBe('/');
		const session = cookiePair(completed, sessionName)!;
		vi.setSystemTime(startTime + 3_600_000);
		await expect((await fixture.request('/auth/session', { headers: { Cookie: session } })).json()).resolves.toMatchObject({ viewer: { login: 'forum-admin' } });
		expect(fixture.exchanges).toHaveLength(2);
		expect(fixture.exchanges[1].get('refresh_token')).toBe(refresh);
		const persisted = await fixture.store.getSession(session.split('=')[1]);
		expect(persisted).toMatchObject({ accessToken: nextAccess, refreshToken: nextRefresh, version: 1 });
	});

	it('lists and provisions only eligible public repositories the user can administer in that installation', async () => {
		const noSession = await fixture.request(`/setup?installation_id=${installationId}`);
		expect(noSession.headers.get('Location')).toBe('/auth/start?returnTo=%2Fsetup%3Finstallation_id%3D601');
		const cookie = await signIn(fixture);
		const options = await fixture.request(`/setup?installation_id=${installationId}`, { headers: { Cookie: cookie } });
		expect(options.status).toBe(200);
		const choiceMarkup = await options.text();
		expect(choiceMarkup).toContain('ExampleOrg/Public-Project');
		for (const denied of ['Team-Project', 'Private-Project', 'Disabled-Project', 'Other-Project']) expect(choiceMarkup).not.toContain(denied);
		expect((await fixture.request('/setup?installation_id=602', { headers: { Cookie: cookie } })).status).toBe(403);
		expect((await fixture.request('/setup', setupRequest(cookie, 71, installationId, 'https://foreign.example'))).status).toBe(403);
		expect((await fixture.request('/setup', setupRequest(cookie, 71, 602))).status).toBe(404);
		expect((await fixture.request('/setup', setupRequest(cookie, 72))).status).toBe(403);
		expect((await fixture.request('/setup', setupRequest(cookie, 73))).status).toBe(403);
		expect((await fixture.request('/setup', setupRequest(cookie, 74))).status).toBe(422);
		expect((await fixture.request('/setup', setupRequest(cookie, 75))).status).toBe(404);
		expect(fixture.requested.some((url) => url.pathname === '/repositories/75')).toBe(false);
		const approved = await fixture.request('/setup', setupRequest(cookie, 71));
		expect(approved.status).toBe(303);
		expect(approved.headers.get('Location')).toBe(canonicalBase + '/');
		await expect(fixture.store.getForum('exampleorg', 'public-project')).resolves.toMatchObject({ repositoryId: 71, nodeId: 'R_PUBLIC', installationId });
	});

	it('serves the SPA shell at its forum path and keeps tenant state out of cached assets', async () => {
		const cookie = await signIn(fixture);
		await fixture.request('/setup', setupRequest(cookie, 71));
		const view = await fixture.request(canonicalBase + '/d/42', { headers: { Cookie: cookie } });
		expect(view.status).toBe(200);
		expect(view.headers.get('Cache-Control')).toBe('no-store');
		expect(view.headers.getSetCookie()).toHaveLength(0);
		const nonce = /'nonce-([\da-f]+)'/.exec(view.headers.get('Content-Security-Policy')!)?.[1];
		expect(nonce?.length).toBe(32);
		const body = await view.text();
		expect(body).toContain(`${canonicalBase}/_app/immutable/example.js`);
		expect(body).toContain(`<script nonce="${nonce}">`);
		expect(body).not.toContain(shellMarker);
		const bootstrap = /id="managed-forum" nonce="[^"]+">([^<]+)<\/script>/.exec(body)?.[1];
		expect(JSON.parse(bootstrap!)).toEqual({ owner: 'ExampleOrg', repo: 'Public-Project', basePath: canonicalBase, sourceUrl: source });
		for (const secret of [cookie.split('=')[1], access, refresh]) expect(body).not.toContain(secret);
		const head = await fixture.request(canonicalBase + '/d/42', { method: 'HEAD' });
		expect(head.status).toBe(200);
		await expect(head.text()).resolves.toBe('');
		const asset = await fixture.request(canonicalBase + '/_app/immutable/example.js');
		expect(asset.headers.get('Cache-Control')).toContain('immutable');
		await expect(asset.text()).resolves.toBe('export const value = "unchanged";');
		expect((await fixture.request(canonicalBase + '/_app/missing.js')).status).toBe(404);
		expect((await fixture.request('/f/ExampleOrg/Unknown-Project/d/42')).status).toBe(404);
	});

	it('checks API origin, authentication, and current repository identity before passing a request to operations', async () => {
		const cookie = await signIn(fixture);
		await fixture.request('/setup', setupRequest(cookie, 71));
		const path = canonicalBase + '/api/graphql';
		const body = { query: operations[0], variables: { owner: 'ExampleOrg', repo: 'Public-Project' } };
		const headers = { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' };
		const init = { method: 'POST', body: JSON.stringify(body) };
		expect((await fixture.request(path, { ...init, headers: { ...headers, Origin: 'https://foreign.example' } })).status).toBe(403);
		expect((await fixture.request(path, { ...init, headers: { Origin: origin } })).status).toBe(401);
		fixture.setRepository({ node_id: 'R_CHANGED' });
		expect((await fixture.request(path, { ...init, headers })).status).toBe(409);
		expect(executeForumOperation).not.toHaveBeenCalled();
		fixture.setRepository({ node_id: 'R_PUBLIC' });
		const accepted = await fixture.request(path, { ...init, headers });
		expect(accepted.status).toBe(200);
		await expect(accepted.json()).resolves.toEqual({ data: { ok: true } });
		expect(executeForumOperation).toHaveBeenCalledWith(expect.objectContaining({ token: access, operations, body, forum: expect.objectContaining({ nodeId: 'R_PUBLIC' }) }));
	});

	it('verifies webhook signatures and disables a removed repository or uninstalled forum', async () => {
		const cookie = await signIn(fixture);
		await fixture.request('/setup', setupRequest(cookie, 71));
		const installation = { id: installationId };
		const deleteEvent = { action: 'deleted', installation };
		expect((await fixture.request('/github/webhook', hook('installation', deleteEvent, 'wrong-secret'))).status).toBe(403);
		expect((await fixture.request(canonicalBase)).status).toBe(200);
		const repoEvent = { installation, repositories_removed: [{ id: 71 }] };
		expect((await fixture.request('/github/webhook', hook('installation_repositories', repoEvent))).status).toBe(200);
		expect((await fixture.request(canonicalBase)).status).toBe(404);
		const restoreEvent = { installation, repositories_added: [{ id: 71 }] };
		expect((await fixture.request('/github/webhook', hook('installation_repositories', restoreEvent))).status).toBe(200);
		expect((await fixture.request(canonicalBase)).status).toBe(200);
		expect((await fixture.request('/github/webhook', hook('installation', deleteEvent))).status).toBe(200);
		expect((await fixture.request(canonicalBase)).status).toBe(404);
		expect((await fixture.request('/setup', setupRequest(cookie, 71))).status).toBe(409);
	});
});
