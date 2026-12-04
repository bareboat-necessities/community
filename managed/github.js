const API_ORIGIN = 'https://api.github.com';
const GITHUB_ORIGIN = 'https://github.com';
const API_VERSION = '2026-03-10';
const CALLBACK_PATH = '/auth/callback';
const PAGE_SIZE = 100;
const MAX_PAGES = 100;

/** @typedef {{ GITHUB_CLIENT_ID?: string, GITHUB_CLIENT_SECRET?: string, GITHUB_APP_SLUG?: string }} GitHubAppSettings */
/** @typedef {{ accessToken: string, expiresIn: number, refreshToken: string, refreshExpiresIn: number }} OAuthTokens */
/** @typedef {{ id: number, nodeId: string | null, owner: string, name: string, private: boolean, hasDiscussions: boolean | null, canAdminister: boolean }} Repository */
/** @typedef {{ data?: Record<string, unknown> | null, errors?: { type?: string, message?: string }[] }} GraphQLResponse */

export class GitHubRequestError extends Error {
	/** @param {number} status @param {string} code @param {string} message @param {number | null} [retryAfter] */
	constructor(status, code, message, retryAfter = null) {
		super(message);
		this.name = 'GitHubRequestError';
		this.status = status;
		this.code = code;
		this.retryAfter = retryAfter;
	}
}

const configurationError = () => new GitHubRequestError(503, 'github_app_unavailable', 'GitHub sign-in is unavailable.');
const invalidResponse = () => new GitHubRequestError(502, 'github_invalid_response', 'GitHub returned an unexpected response.');
const missingRepository = () => new GitHubRequestError(404, 'repository_unavailable', 'The repository is unavailable to this GitHub App installation.');
const authorizationExpired = () => new GitHubRequestError(401, 'github_authorization_expired', 'Sign in with GitHub again to continue.');

/** @param {GitHubAppSettings} env */
export function installationURL(env) {
	const slug = env.GITHUB_APP_SLUG;
	if (!slug || !/^[a-z0-9][a-z0-9-]{0,99}$/.test(slug)) throw configurationError();
	return `${GITHUB_ORIGIN}/apps/${slug}/installations/new`;
}

/** @param {GitHubAppSettings} env */
function appCredentials(env) {
	if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) throw configurationError();
	return { client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET };
}

/** @param {string} origin */
function callbackURL(origin) {
	let url;
	try {
		url = new URL(origin);
	} catch {
		throw configurationError();
	}
	const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
	if (url.origin !== origin || (url.protocol !== 'https:' && !local)) throw configurationError();
	return `${origin}${CALLBACK_PATH}`;
}

/** @param {Uint8Array} bytes */
function base64URL(bytes) {
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** @param {GitHubAppSettings} env @param {string} origin */
export async function beginOAuth(env, origin) {
	const { client_id } = appCredentials(env);
	const redirect_uri = callbackURL(origin);
	const state = base64URL(crypto.getRandomValues(new Uint8Array(32)));
	const verifier = base64URL(crypto.getRandomValues(new Uint8Array(32)));
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
	const params = new URLSearchParams({
		client_id,
		redirect_uri,
		state,
		scope: 'offline_access',
		code_challenge: base64URL(new Uint8Array(digest)),
		code_challenge_method: 'S256'
	});
	return { state, verifier, url: `${GITHUB_ORIGIN}/login/oauth/authorize?${params}` };
}

/** @param {GitHubAppSettings} env @param {string} origin @param {string} code @param {string} verifier */
export async function exchangeOAuth(env, origin, code, verifier) {
	if (!/^[A-Za-z0-9_-]{1,512}$/.test(code) || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) {
		throw new GitHubRequestError(400, 'invalid_github_callback', 'GitHub returned an invalid sign-in callback.');
	}
	return requestOAuthTokens(env, { code, code_verifier: verifier, redirect_uri: callbackURL(origin) });
}

/** @param {GitHubAppSettings} env @param {string} refreshToken */
export async function refreshOAuth(env, refreshToken) {
	if (!validToken(refreshToken, 'ghr_')) throw authorizationExpired();
	return requestOAuthTokens(env, { grant_type: 'refresh_token', refresh_token: refreshToken });
}

/** @param {unknown} token @param {'ghu_' | 'ghr_'} prefix @returns {token is string} */
function validToken(token, prefix) {
	return typeof token === 'string' && token.startsWith(prefix) && /^[A-Za-z0-9_-]{5,1024}$/.test(token);
}

/** @param {unknown} value @returns {value is number} */
function positiveInteger(value) {
	return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/** @param {unknown} value @returns {value is number} */
function validDuration(value) {
	return positiveInteger(value) && value <= 366 * 86400;
}

/** @param {string} url @param {RequestInit} options */
async function send(url, options) {
	try {
		return await fetch(url, { ...options, redirect: 'manual' });
	} catch {
		throw new GitHubRequestError(502, 'github_unreachable', 'Could not reach GitHub. Try again.');
	}
}

/** @param {Response} response */
async function readJSON(response) {
	try {
		return await response.json();
	} catch {
		throw invalidResponse();
	}
}

/** @param {Response} response */
function checkResponse(response) {
	if (response.ok) return;
	const retryHeader = response.headers.get('Retry-After');
	if (response.status === 429 || (response.status === 403 && (
		retryHeader !== null || response.headers.get('X-RateLimit-Remaining') === '0'
	))) {
		const wait = retryHeader === null
			? Number(response.headers.get('X-RateLimit-Reset')) - Math.floor(Date.now() / 1000)
			: Number(retryHeader);
		const retryAfter = positiveInteger(wait) ? Math.min(wait, 86_400) : 60;
		throw new GitHubRequestError(429, 'github_rate_limited', 'GitHub asked the forum to slow down. Try again shortly.', retryAfter);
	}
	if (response.status === 401) throw authorizationExpired();
	if (response.status === 403) throw new GitHubRequestError(403, 'github_forbidden', 'GitHub did not grant access.');
	if (response.status === 404) throw missingRepository();
	throw new GitHubRequestError(502, 'github_request_failed', 'GitHub could not complete the request.');
}

/** @param {GitHubAppSettings} env @param {Record<string, string>} fields @returns {Promise<OAuthTokens>} */
async function requestOAuthTokens(env, fields) {
	const response = await send(`${GITHUB_ORIGIN}/login/oauth/access_token`, {
		method: 'POST',
		headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({ ...appCredentials(env), ...fields })
	});
	const body = await readJSON(response);
	switch (body?.error) {
		case 'bad_verification_code':
		case 'bad_code_verifier':
		case 'bad_refresh_token':
		case 'expired_token':
			throw authorizationExpired();
		case 'incorrect_client_credentials':
		case 'redirect_uri_mismatch':
			throw configurationError();
		case 'unverified_user_email':
			throw new GitHubRequestError(403, 'github_email_unverified', 'Verify your GitHub email address and sign in again.');
	}
	checkResponse(response);
	if (!validToken(body?.access_token, 'ghu_')) throw invalidResponse();
	if (!validToken(body.refresh_token, 'ghr_') || !validDuration(body.expires_in) || !validDuration(body.refresh_token_expires_in)) {
		throw new GitHubRequestError(503, 'github_expiring_tokens_required', 'The forum GitHub App must enable expiring user access tokens.');
	}
	return {
		accessToken: body.access_token,
		expiresIn: body.expires_in,
		refreshToken: body.refresh_token,
		refreshExpiresIn: body.refresh_token_expires_in
	};
}

/** @param {string} accessToken @param {string} path @param {RequestInit} [options] */
async function api(accessToken, path, options = {}) {
	if (!validToken(accessToken, 'ghu_')) throw authorizationExpired();
	const headers = new Headers(options.headers);
	headers.set('Accept', 'application/vnd.github+json');
	headers.set('Authorization', `Bearer ${accessToken}`);
	headers.set('X-GitHub-Api-Version', API_VERSION);
	headers.set('User-Agent', 'Discussion-Kit');
	const response = await send(`${API_ORIGIN}${path}`, {
		...options,
		headers
	});
	checkResponse(response);
	return response;
}

/** @param {unknown} login @returns {login is string} */
function validLogin(login) {
	return typeof login === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(login);
}

/** @param {string} accessToken */
export async function getViewer(accessToken) {
	const body = await readJSON(await api(accessToken, '/user'));
	if (!positiveInteger(body?.id) || !validLogin(body?.login)) throw invalidResponse();
	return {
		id: body.id,
		login: body.login,
		name: typeof body.name === 'string' ? body.name : null,
		avatarUrl: `https://avatars.githubusercontent.com/u/${body.id}`,
		url: `${GITHUB_ORIGIN}/${body.login}`
	};
}

/** @param {string} accessToken @param {string} path @param {'installations' | 'repositories'} key */
async function* pages(accessToken, path, key) {
	for (let page = 1; page <= MAX_PAGES; page++) {
		const response = await api(accessToken, `${path}?per_page=${PAGE_SIZE}&page=${page}`);
		const body = await readJSON(response);
		if (!Array.isArray(body?.[key])) throw invalidResponse();
		yield* body[key];
		// GitHub sets a Link header to mark another page. Build the next request
		// from the original API path so the bearer token never follows that URL.
		if (!/(?:;\s*)rel="next"/i.test(response.headers.get('Link') ?? '')) return;
	}
	throw new GitHubRequestError(422, 'github_result_limit', 'This GitHub installation returned too many results.');
}

/** @param {string} accessToken */
export async function listInstallations(accessToken) {
	const installations = [];
	for await (const item of pages(accessToken, '/user/installations', 'installations')) {
		if (!positiveInteger(item?.id) || !validLogin(item?.account?.login)) throw invalidResponse();
		if (!item.suspended_at) installations.push({ id: item.id, accountLogin: item.account.login });
	}
	return installations;
}

/** @param {unknown} value */
function validRepositoryName(value) {
	return typeof value === 'string' && /^(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/.test(value);
}

/** @param {any} item @returns {Repository} */
function repositorySummary(item) {
	if (!positiveInteger(item?.id) || !validLogin(item?.owner?.login) || !validRepositoryName(item?.name) || typeof item?.private !== 'boolean') {
		throw invalidResponse();
	}
	return {
		id: item.id,
		nodeId: typeof item.node_id === 'string' && /^[A-Za-z0-9_+\/=\-]{1,256}$/.test(item.node_id) ? item.node_id : null,
		owner: item.owner.login,
		name: item.name,
		private: item.private || item.visibility === 'internal',
		hasDiscussions: typeof item.has_discussions === 'boolean' ? item.has_discussions : null,
		canAdminister: item.permissions?.admin === true
	};
}

/** @param {number} installationId */
function installationRepositoriesPath(installationId) {
	if (!positiveInteger(installationId)) throw missingRepository();
	return `/user/installations/${installationId}/repositories`;
}

/** @param {string} accessToken @param {number} installationId @returns {Promise<Repository[]>} */
export async function listInstallationRepositories(accessToken, installationId) {
	const path = installationRepositoriesPath(installationId);
	const repositories = [];
	for await (const item of pages(accessToken, path, 'repositories')) repositories.push(repositorySummary(item));
	return repositories;
}

/** @param {string} accessToken @param {number} repositoryId */
export async function getRepository(accessToken, repositoryId) {
	if (!positiveInteger(repositoryId)) throw missingRepository();
	const item = await readJSON(await api(accessToken, `/repositories/${repositoryId}`));
	const repository = repositorySummary(item);
	const { hasDiscussions, nodeId } = repository;
	if (repository.id !== repositoryId || hasDiscussions === null || nodeId === null) throw invalidResponse();
	return { ...repository, hasDiscussions, nodeId };
}

/**
 * GitHub returns only repositories accessible to both this app installation
 * and the signed-in user. Use that list to prove membership even for public
 * repositories, which a direct repository lookup can otherwise read.
 * @param {string} accessToken @param {number} installationId @param {number} repositoryId
 * @param {{ requireAdmin?: boolean }} [options]
 */
export async function getForumRepository(accessToken, installationId, repositoryId, { requireAdmin = false } = {}) {
	if (!positiveInteger(repositoryId)) throw missingRepository();
	const path = installationRepositoriesPath(installationId);
	for await (const item of pages(accessToken, path, 'repositories')) {
		if (item?.id !== repositoryId) continue;
		const grant = repositorySummary(item);
		if (requireAdmin && !grant.canAdminister) {
			throw new GitHubRequestError(403, 'repository_admin_required', 'A repository administrator must set up this forum.');
		}
		const current = await getRepository(accessToken, repositoryId);
		if (!current.hasDiscussions) {
			throw new GitHubRequestError(422, 'discussions_disabled', 'Enable GitHub Discussions on this repository first.');
		}
		return { ...current, canAdminister: grant.canAdminister };
	}
	throw missingRepository();
}

/**
 * Run a server-selected GitHub operation using a user token. Callers validate
 * the operation and scope its variables to the current forum first.
 * @param {string} accessToken @param {string} query @param {Record<string, unknown>} variables
 * @returns {Promise<GraphQLResponse>}
 */
export async function queryGitHub(accessToken, query, variables) {
	const response = await api(accessToken, '/graphql', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ query, variables })
	});
	const body = await readJSON(response);
	if (!body || typeof body !== 'object' || (!('data' in body) && !Array.isArray(body.errors))) throw invalidResponse();
	return body;
}
