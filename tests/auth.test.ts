import { webcrypto } from 'node:crypto';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

const { mockConfig, setCacheScope, clearCache } = vi.hoisted(() => ({
	mockConfig: {
		repo: { owner: 'o', name: 'r' },
		auth: { allowToken: true, oauth: { clientId: '', proxyUrl: '' } }
	},
	setCacheScope: vi.fn(),
	clearCache: vi.fn()
}));

vi.mock('$lib/config', () => ({ forumConfig: mockConfig }));
vi.mock('$lib/cache', () => ({ setCacheScope, clearCache }));

let auth: (typeof import('$lib/github/auth.svelte'))['auth'];
let fetchMock: Mock;

const viewer = { login: 'alice', name: 'Alice', avatarUrl: 'http://a', url: 'http://u' };
const viewerOk = { ok: true, status: 200, json: async () => ({ data: { viewer } }) };
const namespace = 'discussion-kit:o/r:';
const flowKey = `${namespace}oauth-flow`;
const oauthTokenKey = `${namespace}oauth-token`;
const patTokenKey = `${namespace}pat-token`;
const callback = () => `${location.origin}/community/auth/callback`;

function configureOAuth() {
	mockConfig.auth.oauth = { clientId: 'test-client', proxyUrl: 'https://proxy.example' };
}

function storeFlow(overrides: Record<string, unknown> = {}) {
	history.replaceState({}, '', '/community/auth/callback?code=code&state=state');
	sessionStorage.setItem(flowKey, JSON.stringify({
		state: 'state',
		codeVerifier: 'V'.repeat(43),
		redirectUri: callback(),
		returnPath: '/community/d/447?q=atoms3r#reply',
		...overrides
	}));
}

function storeSharedFlow(overrides: Record<string, unknown> = {}) {
	storeFlow({ expiresAt: Date.now() + 60_000, ...overrides });
	localStorage.setItem(`${flowKey}:state`, sessionStorage.getItem(flowKey)!);
	sessionStorage.removeItem(flowKey);
}

function mockExchange() {
	fetchMock
		.mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: 'ghu_fake' }) })
		.mockResolvedValueOnce(viewerOk);
}

beforeEach(async () => {
	vi.resetModules();
	localStorage.clear();
	sessionStorage.clear();
	history.replaceState({}, '', '/community/');
	mockConfig.auth.allowToken = true;
	mockConfig.auth.oauth = { clientId: '', proxyUrl: '' };
	setCacheScope.mockClear();
	clearCache.mockClear();
	fetchMock = vi.fn();
	vi.stubGlobal('fetch', fetchMock);
	vi.stubGlobal('crypto', webcrypto);
	({ auth } = await import('$lib/github/auth.svelte'));
});

describe('restore and clear the session', () => {
	it('stays signed out if nothing is stored and initializes only once', async () => {
		await auth.init();
		sessionStorage.setItem(patTokenKey, 'not-restored');
		await auth.init();
		expect(auth.loading).toBe(false);
		expect(auth.signedIn).toBe(false);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('does not restore any token when both sign-in methods are disabled', async () => {
		mockConfig.auth.allowToken = false;
		localStorage.setItem('dk:token', 'legacy');
		sessionStorage.setItem(patTokenKey, 'pat');
		sessionStorage.setItem(oauthTokenKey, 'oauth');
		await auth.init();
		expect(auth.canSignIn).toBe(false);
		expect(auth.loading).toBe(false);
		expect(auth.token).toBeNull();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('restores a valid OAuth token with PAT disabled', async () => {
		configureOAuth();
		mockConfig.auth.allowToken = false;
		sessionStorage.setItem(patTokenKey, 'wrong-method');
		sessionStorage.setItem(oauthTokenKey, 'ghu_stored');
		fetchMock.mockResolvedValue(viewerOk);
		await auth.init();
		expect(auth.canSignIn).toBe(true);
		expect(auth.token).toBe('ghu_stored');
		expect(auth.viewer).toEqual(viewer);
		expect(auth.signedIn).toBe(true);
	});

	it('restores a PAT when explicitly allowed', async () => {
		sessionStorage.setItem(patTokenKey, 'pat');
		fetchMock.mockResolvedValue(viewerOk);
		await auth.init();
		expect(auth.token).toBe('pat');
		expect(auth.loading).toBe(false);
	});

	it('clears a revoked session', async () => {
		sessionStorage.setItem(patTokenKey, 'revoked');
		fetchMock.mockResolvedValue({ ok: false, status: 401 });
		await auth.init();
		expect(auth.loading).toBe(false);
		expect(auth.signedIn).toBe(false);
		expect(sessionStorage.getItem(patTokenKey)).toBeNull();
		expect(setCacheScope).toHaveBeenCalledWith(null);
	});

	it('discards a restored identity that resolves after sign-out', async () => {
		sessionStorage.setItem(patTokenKey, 'old');
		fetchMock.mockResolvedValue(viewerOk);
		const pending = auth.init();
		sessionStorage.setItem(oauthTokenKey, 'oauth');
		sessionStorage.setItem(flowKey, 'pending');
		auth.signOut();
		await pending;
		expect(auth.token).toBeNull();
		expect(auth.viewer).toBeNull();
		expect(sessionStorage.getItem(patTokenKey)).toBeNull();
		expect(sessionStorage.getItem(oauthTokenKey)).toBeNull();
		expect(sessionStorage.getItem(flowKey)).toBeNull();
		expect(clearCache).toHaveBeenCalledTimes(1);
	});
});

describe('PAT sign-in', () => {
	it('trims and validates an opt-in token, and stores it only in this tab', async () => {
		fetchMock.mockResolvedValue(viewerOk);
		await auth.signInWithToken('  tok  ');
		expect(auth.token).toBe('tok');
		expect(sessionStorage.getItem(patTokenKey)).toBe('tok');
		expect(Object.keys(localStorage)).toEqual([]);
		expect(setCacheScope).toHaveBeenCalledWith('alice');
		expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer tok');
	});

	it('rejects empty, disabled, or overridden PAT sign-in', async () => {
		await expect(auth.signInWithToken('   ')).rejects.toThrow('required');
		mockConfig.auth.allowToken = false;
		await expect(auth.signInWithToken('tok')).rejects.toThrow('disabled');
		mockConfig.auth.allowToken = true;
		configureOAuth();
		await expect(auth.signInWithToken('tok')).rejects.toThrow('disabled');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('does not persist a credential that fails identity verification', async () => {
		fetchMock.mockResolvedValueOnce({
			ok: true, json: async () => ({ errors: [{ message: 'Bad credentials' }] })
		}).mockResolvedValueOnce({
			ok: true, json: async () => ({ data: { viewer: {} } })
		}).mockResolvedValueOnce({
			ok: true, json: async () => ({})
		});
		await expect(auth.signInWithToken('bad')).rejects.toThrow('Bad credentials');
		await expect(auth.signInWithToken('bad')).rejects.toThrow('no account');
		await expect(auth.signInWithToken('bad')).rejects.toThrow('no account');
		expect(sessionStorage.getItem(patTokenKey)).toBeNull();
	});
});

describe('GitHub App sign-in', () => {
	it('requires both app parameters before creating an authorization flow', async () => {
		mockConfig.auth.oauth.clientId = 'test-client';
		expect(auth.oauthAvailable).toBe(false);
		await expect(auth.beginOAuth(callback())).rejects.toThrow('unavailable');
		await expect(auth.completeOAuth('code', 'state')).rejects.toThrow('unavailable');
	});

	it('validates the callback URL before creating the flow', async () => {
		configureOAuth();
		for (const redirect of [
			'https://example.org/community/auth/callback',
			`${location.origin}/community/not-a-callback`,
			`${callback()}?unexpected=true`
		]) {
			await expect(auth.beginOAuth(redirect)).rejects.toThrow('invalid');
		}
		expect(sessionStorage.getItem(flowKey)).toBeNull();
	});

	it('generates independent random state and verifier values and retains the current thread', async () => {
		configureOAuth();
		history.replaceState({}, '', '/community/d/447?q=atoms3r#reply');
		await auth.beginOAuth(callback());
		const key = Object.keys(localStorage).find((key) => key.startsWith(`${flowKey}:`))!;
		const flow = JSON.parse(localStorage.getItem(key)!);
		expect(flow.state).toMatch(/^[a-zA-Z0-9_-]{43}$/);
		expect(flow.codeVerifier).toMatch(/^[a-zA-Z0-9_-]{43}$/);
		expect(flow.codeVerifier).not.toBe(flow.state);
		expect(flow.redirectUri).toBe(callback());
		expect(flow.returnPath).toBe('/community/d/447?q=atoms3r#reply');
		expect(flow.expiresAt).toBeGreaterThan(Date.now());
		expect(sessionStorage.getItem(flowKey)).toBeNull();
		expect(sessionStorage.getItem(oauthTokenKey)).toBeNull();
	});

	it('retires expired or damaged shared requests and keeps other active tabs’ requests', async () => {
		configureOAuth();
		localStorage.setItem('other', 'keep');
		localStorage.setItem(`${flowKey}:expired`, JSON.stringify({ expiresAt: Date.now() - 1 }));
		localStorage.setItem(`${flowKey}:damaged`, 'broken');
		localStorage.setItem(`${flowKey}:another-tab`, JSON.stringify({ expiresAt: Date.now() + 60_000 }));
		await auth.beginOAuth(callback());
		expect(localStorage.getItem(`${flowKey}:expired`)).toBeNull();
		expect(localStorage.getItem(`${flowKey}:damaged`)).toBeNull();
		expect(localStorage.getItem(`${flowKey}:another-tab`)).not.toBeNull();
		expect(localStorage.getItem('other')).toBe('keep');
	});

	it('completes a matching shared request in a new tab and leaves other states alone', async () => {
		configureOAuth();
		storeSharedFlow();
		mockExchange();
		await expect(auth.completeOAuth('code', 'unrelated')).rejects.toThrow('state is invalid');
		expect(localStorage.getItem(`${flowKey}:state`)).not.toBeNull();
		await expect(auth.completeOAuth('code', 'state')).resolves.toBe('/community/d/447?q=atoms3r#reply');
		expect(localStorage.getItem(`${flowKey}:state`)).toBeNull();
		expect(localStorage.getItem(oauthTokenKey)).toBeNull();
		expect(sessionStorage.getItem(oauthTokenKey)).toBe('ghu_fake');
		await expect(auth.completeOAuth('code', 'state')).rejects.toThrow('state is invalid');
	});

	it('rejects expired shared and tab-local requests', async () => {
		configureOAuth();
		storeSharedFlow({ expiresAt: Date.now() - 1 });
		await expect(auth.completeOAuth('code', 'state')).rejects.toThrow('state is invalid');
		storeSharedFlow({ expiresAt: undefined });
		await expect(auth.completeOAuth('code', 'state')).rejects.toThrow('state is invalid');
		storeFlow({ expiresAt: Date.now() - 1 });
		await expect(auth.completeOAuth('code', 'state')).rejects.toThrow('state is invalid');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('uses tab-local storage when the browser blocks shared storage', async () => {
		configureOAuth();
		const read = Storage.prototype.getItem;
		const write = Storage.prototype.setItem;
		const readSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key) {
			if (this === localStorage) throw new Error('blocked');
			return read.call(this, key);
		});
		const writeSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
			if (this === localStorage) throw new Error('blocked');
			write.call(this, key, value);
		});
		try {
			await auth.beginOAuth(callback());
			const flow = JSON.parse(sessionStorage.getItem(flowKey)!);
			history.replaceState({}, '', '/community/auth/callback');
			mockExchange();
			await expect(auth.completeOAuth('code', flow.state)).resolves.toBe('/community/');
		} finally {
			readSpy.mockRestore();
			writeSpy.mockRestore();
		}
	});

	it('does not start a redirect after a sign-out interrupted state generation', async () => {
		configureOAuth();
		const pending = auth.beginOAuth(callback());
		auth.signOut();
		await expect(pending).rejects.toThrow('interrupted');
		expect(sessionStorage.getItem(flowKey)).toBeNull();
	});

	it('consumes state on OAuth rejection, cancellation, and malformed flows', async () => {
		configureOAuth();
		await expect(auth.completeOAuth('code', 'state')).rejects.toThrow('state is invalid');
		storeFlow();
		await expect(auth.completeOAuth('code', 'wrong')).rejects.toThrow('state is invalid');
		expect(sessionStorage.getItem(flowKey)).toBeNull();
		storeFlow();
		await expect(auth.completeOAuth(null, 'state')).rejects.toThrow('canceled');
		storeFlow();
		await expect(auth.completeOAuth('code', null)).rejects.toThrow('canceled');
		storeFlow({ redirectUri: `${callback()}?different=true` });
		await expect(auth.completeOAuth('code', 'state')).rejects.toThrow('state is invalid');
		storeFlow({ codeVerifier: null });
		await expect(auth.completeOAuth('code', 'state')).rejects.toThrow('state is invalid');
		storeFlow({ returnPath: null });
		await expect(auth.completeOAuth('code', 'state')).rejects.toThrow('state is invalid');
		sessionStorage.setItem(flowKey, 'invalid json');
		await expect(auth.completeOAuth('code', 'state')).rejects.toThrow('state is invalid');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('reports HTTP failures and empty OAuth responses', async () => {
		configureOAuth();
		storeFlow();
		fetchMock.mockResolvedValueOnce({ ok: false, json: async () => { throw new Error('not JSON'); } });
		await expect(auth.completeOAuth('code', 'state')).rejects.toThrow('could not be completed');
		storeFlow();
		fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({}) });
		await expect(auth.completeOAuth('code', 'state')).rejects.toThrow('no access token');
		expect(sessionStorage.getItem(oauthTokenKey)).toBeNull();
		expect(auth.loading).toBe(false);
	});

	it('explains known exchange errors and hides unrecognized details', async () => {
		configureOAuth();
		storeFlow();
		fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'incorrect_client_credentials' }) });
		await expect(auth.completeOAuth('code', 'state')).rejects.toThrow('app credentials');
		storeFlow();
		fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'arbitrary response' }) });
		await expect(auth.completeOAuth('code', 'state')).rejects.toThrow('could not be completed');
	});

	it('does not use a token exchange that finishes after sign-out', async () => {
		configureOAuth();
		storeFlow();
		mockExchange();
		const pending = auth.completeOAuth('code', 'state');
		auth.signOut();
		await expect(pending).rejects.toThrow('interrupted');
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(sessionStorage.getItem(oauthTokenKey)).toBeNull();
		expect(auth.signedIn).toBe(false);
	});

	it('exchanges a code for a user token and returns to the originating discussion', async () => {
		configureOAuth();
		mockConfig.auth.allowToken = false;
		storeFlow();
		mockExchange();
		expect(await auth.completeOAuth('code', 'state')).toBe('/community/d/447?q=atoms3r#reply');
		expect(auth.viewer).toEqual(viewer);
		expect(auth.token).toBe('ghu_fake');
		expect(sessionStorage.getItem(oauthTokenKey)).toBe('ghu_fake');
		expect(sessionStorage.getItem(flowKey)).toBeNull();
		expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
			code: 'code', code_verifier: 'V'.repeat(43), redirect_uri: callback()
		});
		await expect(auth.completeOAuth('code', 'state')).rejects.toThrow('state is invalid');
	});

	it.each([
		['https://elsewhere.example/community/', '/community/'],
		['//elsewhere.example/', '/community/'],
		[`${location.origin}//elsewhere.example`, '/community/'],
		['/community-other/', '/community/'],
		['/community/../other/', '/community/'],
		['/community/auth/callback/?code=code', '/community/'],
		['https://[malformed', '/community/'],
		['/community', '/community']
	])('safely resolves the return target %s', async (returnPath, expected) => {
		configureOAuth();
		storeFlow({ returnPath });
		mockExchange();
		expect(await auth.completeOAuth('code', 'state')).toBe(expected);
	});
});
