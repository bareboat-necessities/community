// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	GitHubRequestError,
	beginOAuth,
	exchangeOAuth,
	getForumRepository,
	getRepository,
	getViewer,
	installationURL,
	listInstallationRepositories,
	listInstallations,
	queryGitHub,
	refreshOAuth
} from '../managed/github.js';

const env = { GITHUB_CLIENT_ID: 'Iv123', GITHUB_CLIENT_SECRET: 'app-secret', GITHUB_APP_SLUG: 'discussion-forum' };
const origin = 'https://forum.example';
const verifier = 'v'.repeat(43);
const token = 'ghu_user';
const refreshToken = 'ghr_refresh';
const credentials = {
	access_token: token,
	refresh_token: refreshToken,
	expires_in: 28_800,
	refresh_token_expires_in: 15_897_600
};
const repository = {
	id: 42,
	node_id: 'R_example',
	owner: { login: 'example-org' },
	name: 'project',
	private: false,
	visibility: 'public',
	has_discussions: true,
	permissions: { admin: true }
};

const fetchMock = vi.fn<typeof fetch>();
const json = (data: unknown, init?: ResponseInit) => Response.json(data, init);

beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe('managed GitHub OAuth', () => {
	it('uses a fresh independent state and SHA-256 verifier with the single callback', async () => {
		const { state, verifier: pkce, url } = await beginOAuth(env, origin);
		const oauth = new URL(url);
		expect(oauth.origin + oauth.pathname).toBe('https://github.com/login/oauth/authorize');
		expect(state).toMatch(/^[\w-]{43}$/);
		expect(pkce).toMatch(/^[\w-]{43}$/);
		expect(pkce).not.toBe(state);
		const second = await beginOAuth(env, origin);
		expect(second.state).not.toBe(state);
		expect(Object.fromEntries(oauth.searchParams)).toEqual({
			client_id: env.GITHUB_CLIENT_ID,
			redirect_uri: origin + '/auth/callback',
			state,
			scope: 'offline_access',
			code_challenge_method: 'S256',
			code_challenge: Buffer.from(await crypto.subtle.digest('SHA-256', Buffer.from(pkce))).toString('base64url')
		});
		expect(url).not.toContain(env.GITHUB_CLIENT_SECRET);
		expect(url).not.toContain(pkce);
	});

	it('builds the configured app install URL and permits local callback testing', async () => {
		expect(installationURL(env)).toBe('https://github.com/apps/discussion-forum/installations/new');
		const local = await beginOAuth(env, 'http://localhost:8787');
		expect(new URL(local.url).searchParams.get('redirect_uri')).toBe('http://localhost:8787/auth/callback');
	});

	it('rejects unavailable app credentials and an invalid callback origin', async () => {
		for (const unsafe of ['none', 'http://external.example', origin + '/path', 'https://user@forum.example']) {
			await expect(beginOAuth(env, unsafe)).rejects.toMatchObject({ status: 503 });
		}
		await expect(beginOAuth({ ...env, GITHUB_CLIENT_ID: '' }, origin)).rejects.toMatchObject({ status: 503 });
		await expect(beginOAuth({ ...env, GITHUB_CLIENT_SECRET: '' }, origin)).rejects.toMatchObject({ status: 503 });
		expect(() => installationURL({})).toThrow(GitHubRequestError);
		expect(() => installationURL({ GITHUB_APP_SLUG: 'x/installations/new' })).toThrow(GitHubRequestError);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('exchanges the code and rotates expiring credentials server-side', async () => {
		fetchMock.mockResolvedValueOnce(json(credentials)).mockResolvedValueOnce(json({
			...credentials,
			access_token: 'ghu_reissued',
			refresh_token: 'ghr_reissued'
		}));
		await expect(exchangeOAuth(env, origin, 'valid-code', verifier)).resolves.toEqual({
			accessToken: token,
			refreshToken,
			expiresIn: 28_800,
			refreshExpiresIn: 15_897_600
		});
		await expect(refreshOAuth(env, refreshToken)).resolves.toMatchObject({ accessToken: 'ghu_reissued', refreshToken: 'ghr_reissued' });
		const [exchange, refresh] = fetchMock.mock.calls;
		expect(exchange[0]).toBe('https://github.com/login/oauth/access_token');
		expect(exchange[1]?.redirect).toBe('manual');
		expect(Object.fromEntries(exchange[1]?.body as URLSearchParams)).toEqual({
			client_id: env.GITHUB_CLIENT_ID,
			client_secret: env.GITHUB_CLIENT_SECRET,
			code: 'valid-code',
			code_verifier: verifier,
			redirect_uri: origin + '/auth/callback'
		});
		expect(Object.fromEntries(refresh[1]?.body as URLSearchParams)).toEqual({
			client_id: env.GITHUB_CLIENT_ID,
			client_secret: env.GITHUB_CLIENT_SECRET,
			grant_type: 'refresh_token',
			refresh_token: refreshToken
		});
	});

	it('blocks malformed codes, verifiers, and non-refresh tokens before requests', async () => {
		await expect(exchangeOAuth(env, origin, '', verifier)).rejects.toMatchObject({ status: 400 });
		await expect(exchangeOAuth(env, origin, 'valid-code', 'short')).rejects.toMatchObject({ status: 400 });
		await expect(refreshOAuth(env, 'ghp_pat')).rejects.toMatchObject({ status: 401 });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each([
		['bad_verification_code', 401, 'github_authorization_expired'],
		['bad_code_verifier', 401, 'github_authorization_expired'],
		['bad_refresh_token', 401, 'github_authorization_expired'],
		['expired_token', 401, 'github_authorization_expired'],
		['incorrect_client_credentials', 503, 'github_app_unavailable'],
		['redirect_uri_mismatch', 503, 'github_app_unavailable'],
		['unverified_user_email', 403, 'github_email_unverified']
	])('maps GitHub OAuth failure %s to a safe error', async (error, status, code) => {
		fetchMock.mockResolvedValue(json({ error, error_description: 'internal-details' }));
		await expect(exchangeOAuth(env, origin, 'valid-code', verifier)).rejects.toMatchObject({ status, code });
		await expect(exchangeOAuth(env, origin, 'valid-code', verifier)).rejects.not.toThrow(/internal-details/);
	});

	it.each([
		{ refresh_token: 'ghu_wrong_token' },
		{ expires_in: 0 },
		{ expires_in: 0.5 },
		{ refresh_token_expires_in: '300' },
		{ refresh_token_expires_in: Number.MAX_SAFE_INTEGER }
	])('refuses credentials without a usable expiry %o', async (fields) => {
		fetchMock.mockResolvedValue(json({ ...credentials, ...fields }));
		await expect(exchangeOAuth(env, origin, 'valid-code', verifier)).rejects.toMatchObject({
			status: 503, code: 'github_expiring_tokens_required'
		});
	});

	it('fails closed if GitHub returns a non-user token or malformed OAuth body', async () => {
		fetchMock.mockResolvedValueOnce(json({ ...credentials, access_token: 'ghs_wrong' }))
			.mockResolvedValueOnce(new Response('not JSON'));
		for (const _response of [1, 2]) {
			await expect(exchangeOAuth(env, origin, 'valid-code', verifier)).rejects.toMatchObject({
				status: 502, code: 'github_invalid_response'
			});
		}
	});
});

describe('managed GitHub installation checks', () => {
	it('reads the signed-in user and derives a safe profile URL', async () => {
		fetchMock.mockResolvedValueOnce(json({ id: 13, login: 'test-user', name: 'Test User', html_url: 'ignored' }));
		await expect(getViewer(token)).resolves.toEqual({
			id: 13,
			login: 'test-user',
			name: 'Test User',
			avatarUrl: 'https://avatars.githubusercontent.com/u/13',
			url: 'https://github.com/test-user'
		});
		fetchMock.mockResolvedValueOnce(json({ id: 13, login: 'test-user' }));
		await expect(getViewer(token)).resolves.toMatchObject({ name: null });
		fetchMock.mockResolvedValueOnce(json({ id: 13, login: 'invalid/handle' }));
		await expect(getViewer(token)).rejects.toMatchObject({ code: 'github_invalid_response' });
		await expect(getViewer('ghp_pat')).rejects.toMatchObject({ status: 401 });
	});

	it('only uses the Link header as a page marker and skips suspended installations', async () => {
		fetchMock.mockResolvedValueOnce(json({ installations: [{ id: 3, account: { login: 'team' } }] }, {
			headers: { Link: '<https://external.example/next>; rel="next"' }
		})).mockResolvedValueOnce(json({ installations: [
			{ id: 4, account: { login: 'team2' }, suspended_at: 'previously' },
			{ id: 5, account: { login: 'team3' }, suspended_at: null }
		] }));
		await expect(listInstallations(token)).resolves.toEqual([{ id: 3, accountLogin: 'team' }, { id: 5, accountLogin: 'team3' }]);
		expect(fetchMock.mock.calls.map(([resource]) => resource)).toEqual([
			'https://api.github.com/user/installations?per_page=100&page=1',
			'https://api.github.com/user/installations?per_page=100&page=2'
		]);
	});

	it('rejects malformed installation records and bounds runaway pagination', async () => {
		fetchMock.mockResolvedValueOnce(json({ installations: {} })).mockResolvedValueOnce(json({ installations: [{ id: 1 }] }));
		for (const _response of [1, 2]) {
			await expect(listInstallations(token)).rejects.toMatchObject({ code: 'github_invalid_response' });
		}
		fetchMock.mockImplementation(async () => json({ installations: [] }, { headers: { Link: '<next>; rel="next"' } }));
		await expect(listInstallations(token)).rejects.toMatchObject({ status: 422, code: 'github_result_limit' });
		expect(fetchMock).toHaveBeenCalledTimes(102);
	});

	it('reads repository options without assuming minimal results include discussions or IDs', async () => {
		fetchMock.mockResolvedValueOnce(json({ repositories: [
			repository,
			{ ...repository, id: 53, private: true, node_id: undefined, has_discussions: undefined, permissions: {} },
			{ ...repository, id: 44, visibility: 'internal' }
		] }));
		await expect(listInstallationRepositories(token, 6)).resolves.toMatchObject([
			{ id: 42, nodeId: 'R_example', owner: 'example-org', private: false, canAdminister: true, hasDiscussions: true },
			{ id: 53, nodeId: null, private: true, canAdminister: false, hasDiscussions: null },
			{ id: 44, private: true }
		]);
		await expect(listInstallationRepositories(token, 0)).rejects.toMatchObject({ status: 404 });
		fetchMock.mockResolvedValueOnce(json({ repositories: [{ ...repository, name: '..' }] }));
		await expect(listInstallationRepositories(token, 6)).rejects.toMatchObject({ code: 'github_invalid_response' });
	});

	it('verifies repository membership and admin access before refreshing metadata', async () => {
		const list = [
			null,
			{ ...repository, id: 23 },
			{ ...repository, node_id: null, has_discussions: undefined }
		];
		fetchMock.mockResolvedValueOnce(json({ repositories: list }))
			.mockResolvedValueOnce(json({ ...repository, name: 'renamed', permissions: { admin: false } }));
		await expect(getForumRepository(token, 13, 42, { requireAdmin: true })).resolves.toMatchObject({
			id: 42,
			nodeId: 'R_example',
			name: 'renamed',
			hasDiscussions: true,
			canAdminister: true
		});
		expect(fetchMock.mock.calls.map(([resource]) => resource)).toEqual([
			'https://api.github.com/user/installations/13/repositories?per_page=100&page=1',
			'https://api.github.com/repositories/42'
		]);
	});

	it('rejects an uninstalled repository and a non-admin trying to provision', async () => {
		fetchMock.mockResolvedValueOnce(json({ repositories: [{ ...repository, id: 23 }] }))
			.mockResolvedValueOnce(json({ repositories: [{ ...repository, permissions: { admin: false } }] }));
		await expect(getForumRepository(token, 13, 42)).rejects.toMatchObject({ status: 404 });
		await expect(getForumRepository(token, 13, 42, { requireAdmin: true })).rejects.toMatchObject({
			status: 403, code: 'repository_admin_required'
		});
		await expect(getForumRepository(token, 13, 0)).rejects.toMatchObject({ status: 404 });
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('rejects disabled Discussions and a mismatching repository identity upstream', async () => {
		fetchMock.mockResolvedValueOnce(json({ repositories: [repository] }))
			.mockResolvedValueOnce(json({ ...repository, has_discussions: false }))
			.mockResolvedValueOnce(json({ ...repository, id: 43 }))
			.mockResolvedValueOnce(json({ ...repository, has_discussions: null }))
			.mockResolvedValueOnce(json({ ...repository, node_id: '' }));
		await expect(getForumRepository(token, 13, 42)).rejects.toMatchObject({ status: 422, code: 'discussions_disabled' });
		for (const _response of [1, 2, 3]) {
			await expect(getRepository(token, 42)).rejects.toMatchObject({ code: 'github_invalid_response' });
		}
		await expect(getRepository(token, 0)).rejects.toMatchObject({ status: 404 });
	});

	it('distinguishes GitHub authorization, rate limiting, redirects, invalid JSON, and transport errors', async () => {
		fetchMock
			.mockResolvedValueOnce(new Response(null, { status: 401 }))
			.mockResolvedValueOnce(new Response(null, { status: 403 }))
			.mockResolvedValueOnce(new Response(null, { status: 404 }))
			.mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '15' } }))
			.mockResolvedValueOnce(new Response(null, { status: 403, headers: { 'X-RateLimit-Remaining': '0' } }))
			.mockResolvedValueOnce(new Response(null, { status: 403, headers: { 'Retry-After': '200000' } }))
			.mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: 'https://other.example' } }))
			.mockResolvedValueOnce(new Response('invalid response'))
			.mockRejectedValueOnce(new Error('private network details'));
		for (const expected of [
			{ status: 401, code: 'github_authorization_expired' },
			{ status: 403, code: 'github_forbidden' },
			{ status: 404, code: 'repository_unavailable' },
			{ status: 429, code: 'github_rate_limited', retryAfter: 15 },
			{ status: 429, code: 'github_rate_limited', retryAfter: 60 },
			{ status: 429, code: 'github_rate_limited', retryAfter: 86_400 },
			{ status: 502, code: 'github_request_failed' },
			{ status: 502, code: 'github_invalid_response' },
			{ status: 502, code: 'github_unreachable' }
		]) await expect(getRepository(token, 42)).rejects.toMatchObject(expected);
		expect(fetchMock.mock.calls[6][1]?.redirect).toBe('manual');
	});

	it('runs a server-selected GraphQL query with the user token and validated response shape', async () => {
		const query = 'query { viewer { login } }';
		fetchMock.mockResolvedValueOnce(json({ data: { viewer: null }, errors: [{ type: 'NOT_FOUND', message: 'no viewer' }] }))
			.mockResolvedValueOnce(json({ errors: [{ message: 'failed' }] }))
			.mockResolvedValueOnce(json({ unexpected: true }));
		await expect(queryGitHub(token, query, {})).resolves.toMatchObject({ data: { viewer: null }, errors: [{ type: 'NOT_FOUND' }] });
		await expect(queryGitHub(token, query, {})).resolves.toMatchObject({ errors: [{ message: 'failed' }] });
		await expect(queryGitHub(token, query, {})).rejects.toMatchObject({ code: 'github_invalid_response' });
		const [resource, request] = fetchMock.mock.calls[0];
		const headers = new Headers(request?.headers);
		expect(resource).toBe('https://api.github.com/graphql');
		expect(headers.get('authorization')).toBe('Bearer ' + token);
		expect(headers.get('content-type')).toBe('application/json');
		expect(request?.body).toBe(JSON.stringify({ query, variables: {} }));
	});
});
