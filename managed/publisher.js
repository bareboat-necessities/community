import { escapeHtml, page } from './pages.js';
import { readBody, RequestError, requireWriteOrigin } from './requests.js';

const registrationPath = '/publisher';
const completionPath = '/publisher/complete';
const stateCookie = '__Host-discussion-kit-publisher';
const statePattern = /^[A-Za-z0-9_-]{43}$/;
const setupKeyPattern = /^[A-Za-z0-9_-]{32,256}$/;
const slugPattern = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const decoder = new TextDecoder();
const encoder = new TextEncoder();
const appVariables = ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'GITHUB_APP_SLUG', 'GITHUB_WEBHOOK_SECRET'];

/** @typedef {ReturnType<import('./store.js')['createManagedStore']>} Store */

/** @param {Record<string, any>} env */
function hasAppOverride(env) {
	return appVariables.some((name) => Boolean(env[name]));
}

/** @param {Record<string, any>} env @param {Store} store */
export async function withPublisherCredentials(env, store) {
	// Use a single registration. A partial explicit override must fail closed
	// instead of combining credentials belonging to different GitHub Apps.
	if (hasAppOverride(env)) return env;
	const registration = await store.getAppCredentials();
	return registration ? { ...env, ...registration } : env;
}

/** @param {Record<string, any>} env @param {Request} request @param {URL} url @param {Store} store */
async function publisherSettings(env, request, url, store) {
	const { GITHUB_PUBLISHER: organization, PUBLISHER_BOOTSTRAP_KEY: key, PUBLIC_ORIGIN: origin } = env;
	const useSiteSignIn = env.PUBLISHER_USE_SITE_SIGN_IN === '1';
	const siteUserId = useSiteSignIn ? request.headers.get('oai-authenticated-user-id')?.trim() : undefined;
	// Sites injects visitor identity at its authenticated edge. Enable this
	// option only on a confirmed owner-private Site and disable it before launch.
	const authorized = useSiteSignIn
		? !key && siteUserId && siteUserId.length <= 256 && (!env.PUBLISHER_SITE_OWNER_ID || env.PUBLISHER_SITE_OWNER_ID === siteUserId)
		: matches(key, setupKeyPattern);
	if (typeof organization !== 'string' || !slugPattern.test(organization) ||
		!authorized || origin !== url.origin || url.protocol !== 'https:' ||
		hasAppOverride(env) || await store.getAppCredentials()) {
		throw new RequestError(404, 'Publisher setup is unavailable.');
	}
	const name = env.GITHUB_PUBLISHER_APP_NAME?.trim() || 'Discussion Kit Forums';
	if (name.length > 34) throw new RequestError(503, 'The configured GitHub App name is too long.');
	return { organization, key: useSiteSignIn ? null : /** @type {string} */ (key), origin, name, siteUserId };
}

/** @param {string} key @param {string | null} submitted */
async function checkKey(key, submitted) {
	if (submitted === null || !setupKeyPattern.test(submitted)) return false;
	const [expected, actual] = await Promise.all([key, submitted].map(async (value) =>
		new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)))
	));
	let differences = 0;
	for (let index = 0; index < expected.length; index++) differences |= expected[index] ^ actual[index];
	return differences === 0;
}

/** @param {string} value @param {number} seconds */
function publisherCookie(value, seconds) {
	return `${stateCookie}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`;
}

/** @param {Request} request */
function cookieState(request) {
	return request.headers.get('Cookie')?.split(';')
		.map((part) => part.trim()).find((part) => part.startsWith(`${stateCookie}=`))?.slice(stateCookie.length + 1);
}

/** @param {Record<string, any>} env @param {Request} request @param {Store} store @param {Awaited<ReturnType<typeof publisherSettings>>} settings */
async function startPublisher(env, request, store, { organization, origin, key, name, siteUserId }) {
	requireWriteOrigin(request, origin);
	if (key) {
		if (!request.headers.get('Content-Type')?.startsWith('application/x-www-form-urlencoded')) {
			throw new RequestError(415, 'Use the publisher setup form.');
		}
		const form = new URLSearchParams(decoder.decode(await readBody(request, 1024)));
		if (!await checkKey(key, form.get('bootstrap_key'))) throw new RequestError(403, 'The publisher setup key was rejected.');
	}
	const state = await store.createPublisherChallenge(siteUserId);
	if (!state) throw new RequestError(409, 'A GitHub registration is already in progress. Wait for it to finish or expire.');
	const destination = `https://github.com/organizations/${organization}/settings/apps/new?${new URLSearchParams({ state })}`;
	const manifest = {
		name,
		url: `${origin}/`,
		hook_attributes: { url: `${origin}/github/webhook`, active: true },
		redirect_url: `${origin}${completionPath}`,
		callback_urls: [`${origin}/auth/callback`],
		setup_url: `${origin}/setup`,
		setup_on_update: true,
		request_oauth_on_install: false,
		public: true,
		default_permissions: { discussions: 'write' }
	};
	const result = page(env, 'Create the GitHub App', `<p>Continue to GitHub as an owner of <strong>${escapeHtml(organization)}</strong> to review and create the app.</p>
<form method="post" target="_top" action="${escapeHtml(destination)}"><input type="hidden" name="manifest" value="${escapeHtml(JSON.stringify(manifest))}"><button type="submit">Continue on GitHub</button></form>`);
	result.headers.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action https://github.com; frame-ancestors 'none'; base-uri 'none'");
	result.headers.set('Set-Cookie', publisherCookie(state, 600));
	return result;
}

/** @param {string} code */
async function convertManifest(code) {
	try {
		const response = await fetch(`https://api.github.com/app-manifests/${code}/conversions`, {
			method: 'POST',
			redirect: 'manual',
			headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2026-03-10', 'User-Agent': 'Discussion-Kit' }
		});
		if (response.status === 201) return await response.json();
	} catch {
		// The provider response can contain private keys. Never report its body.
	}
	throw new RequestError(502, 'GitHub could not finish the registration. Check the GitHub App settings before starting again.');
}

/** @param {unknown} value @param {RegExp} pattern @returns {value is string} */
function matches(value, pattern) {
	return typeof value === 'string' && pattern.test(value);
}

/** @param {any} result @param {Awaited<ReturnType<typeof publisherSettings>>} settings */
function credentials(result, { organization, origin }) {
	const homepage = result?.external_url;
	const permissions = result?.permissions;
	if (!matches(result?.owner?.login, slugPattern) || result.owner.login.toLowerCase() !== organization.toLowerCase() ||
		(result.owner.type !== undefined && result.owner.type !== 'Organization') ||
		(homepage !== origin && homepage !== `${origin}/`) || result.public === false ||
		permissions?.discussions !== 'write' || Object.entries(permissions).some(([name, grant]) =>
			name !== 'discussions' && !(name === 'metadata' && grant === 'read'))) {
		throw new RequestError(403, 'GitHub returned a registration that differs from the requested publisher or permissions.');
	}
	// The documented API response always includes the homepage but may omit
	// callback/webhook settings. Verify those fields if GitHub returns them.
	const callback = `${origin}/auth/callback`;
	if ((result.callback_urls !== undefined && (!Array.isArray(result.callback_urls) ||
		result.callback_urls.length !== 1 || result.callback_urls[0] !== callback)) ||
		(result.callback_url !== undefined && result.callback_url !== callback) ||
		(result.setup_url !== undefined && result.setup_url !== `${origin}/setup`) ||
		(result.hook_attributes !== undefined && result.hook_attributes?.url !== `${origin}/github/webhook`)) {
		throw new RequestError(403, 'GitHub returned different forum setup or authorization addresses.');
	}
	if (!matches(result.client_id, /^[A-Za-z0-9._-]{8,128}$/) ||
		!matches(result.client_secret, /^[A-Za-z0-9_-]{16,256}$/) ||
		!matches(result.slug, /^[a-z0-9][a-z0-9-]{0,99}$/) ||
		!matches(result.webhook_secret, /^[A-Za-z0-9_-]{16,256}$/)) {
		throw new RequestError(502, 'GitHub did not return usable registration credentials.');
	}
	return {
		GITHUB_CLIENT_ID: result.client_id,
		GITHUB_CLIENT_SECRET: result.client_secret,
		GITHUB_APP_SLUG: result.slug,
		GITHUB_WEBHOOK_SECRET: result.webhook_secret
	};
}

/** @param {Request} request @param {URL} url @param {Store} store @param {Awaited<ReturnType<typeof publisherSettings>>} settings */
async function completePublisher(request, url, store, settings) {
	const state = url.searchParams.get('state');
	const code = url.searchParams.get('code');
	if (!matches(state, statePattern) || state !== cookieState(request) || !matches(code, /^[A-Za-z0-9_-]{1,512}$/) ||
		!await store.consumePublisherChallenge(state, settings.siteUserId)) {
		throw new RequestError(400, 'GitHub registration expired. Start again from the publisher setup page.');
	}
	const registration = credentials(await convertManifest(code), settings);
	if (!await store.saveAppCredentials(registration)) throw new RequestError(409, 'The forum already has a GitHub App registration.');
	return new Response(null, { status: 303, headers: {
		Location: '/', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Set-Cookie': publisherCookie('', 0)
	} });
}

/** @param {{ request: Request, url: URL, env: Record<string, any>, store: Store }} options */
export async function publisherRoute({ request, url, env, store }) {
	const settings = await publisherSettings(env, request, url, store);
	switch (`${request.method} ${url.pathname}`) {
		case `GET ${registrationPath}`:
			return page(env, 'Set up the discussion forum', `<p>Register the app under <strong>${escapeHtml(settings.organization)}</strong>.</p>
<form method="post" action="${registrationPath}">${settings.key ? '<label>Publisher setup key <input name="bootstrap_key" type="password" autocomplete="off" minlength="32" maxlength="256" required></label>' : ''}<div class="actions"><button type="submit">Continue</button></div></form>`);
		case `POST ${registrationPath}`: return startPublisher(env, request, store, settings);
		case `GET ${completionPath}`: return completePublisher(request, url, store, settings);
		default: throw new RequestError(405, 'Use the publisher setup form.');
	}
}
