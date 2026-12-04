// @vitest-environment node
import { decodeHTML } from 'entities';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publisherRoute, withPublisherCredentials } from '../managed/publisher.js';
import type { createManagedStore } from '../managed/store.js';

type Env = Record<string, unknown>;
type Store = ReturnType<typeof createManagedStore>;
const origin = 'https://forum.example';
const bootstrapKey = 'k'.repeat(43);
const state = 's'.repeat(43);
const siteUserId = 'oai-site-operator';
const stateCookie = `__Host-discussion-kit-publisher=${state}`;
const env = { GITHUB_PUBLISHER: 'Pilot-Group', PUBLIC_ORIGIN: origin, PUBLISHER_BOOTSTRAP_KEY: bootstrapKey };
const siteEnv = { GITHUB_PUBLISHER: env.GITHUB_PUBLISHER, PUBLIC_ORIGIN: origin, PUBLISHER_USE_SITE_SIGN_IN: '1' };
const returned = {
	owner: { login: 'pilot-group', type: 'Organization' },
	external_url: `${origin}/`,
	permissions: { discussions: 'write', metadata: 'read' },
	client_id: 'Iv23.example',
	client_secret: 's'.repeat(40),
	slug: 'discussion-kit-forums',
	webhook_secret: 'w'.repeat(40),
	pem: 'unused-private-key-material'
};
const saved = {
	GITHUB_CLIENT_ID: returned.client_id,
	GITHUB_CLIENT_SECRET: returned.client_secret,
	GITHUB_APP_SLUG: returned.slug,
	GITHUB_WEBHOOK_SECRET: returned.webhook_secret
};
const callback = `/publisher/complete?state=${state}&code=github-conversion`;

const store = {
	getAppCredentials: vi.fn<Store['getAppCredentials']>(),
	saveAppCredentials: vi.fn<Store['saveAppCredentials']>(),
	createPublisherChallenge: vi.fn<Store['createPublisherChallenge']>(),
	consumePublisherChallenge: vi.fn<Store['consumePublisherChallenge']>()
};
const fetchMock = vi.fn<typeof fetch>();

function route(path: string, init: RequestInit = {}, settings: Env = env) {
	const request = new Request(new URL(path, origin), init);
	return publisherRoute({ request, url: new URL(request.url), env: settings, store: store as unknown as Store });
}

function portableStart(submitted = bootstrapKey) {
	return route('/publisher', { method: 'POST', headers: { Origin: origin }, body: new URLSearchParams({ bootstrap_key: submitted }) });
}

beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
	store.getAppCredentials.mockReset().mockResolvedValue(null);
	store.createPublisherChallenge.mockReset().mockResolvedValue(state);
	store.consumePublisherChallenge.mockReset().mockResolvedValue(true);
	store.saveAppCredentials.mockReset().mockResolvedValue(true);
});

afterEach(() => vi.unstubAllGlobals());

describe('managed publisher enrollment', () => {
	it('presents a same-origin password form without exposing setup credentials or accepting a request from an unconfigured address', async () => {
		const page = await route(`/publisher?bootstrap_key=${bootstrapKey}`);
		const html = await page.text();
		expect(page.status).toBe(200);
		expect(page.headers.get('Cache-Control')).toBe('no-store');
		expect(page.headers.get('Content-Security-Policy')).toContain("form-action 'self'");
		expect(html).toContain('action="/publisher"');
		expect(html).toContain('type="password"');
		expect(html).toContain(env.GITHUB_PUBLISHER);
		expect(html).not.toContain(bootstrapKey);
		await expect(route('https://other.example/publisher')).rejects.toMatchObject({ status: 404 });
		await expect(route('http://forum.example/publisher', {}, { ...env, PUBLIC_ORIGIN: 'http://forum.example' })).rejects.toMatchObject({ status: 404 });
		await expect(route('/publisher', { method: 'DELETE' })).rejects.toMatchObject({ status: 405 });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('disables publisher setup when explicit or stored GitHub App credentials are present', async () => {
		await expect(route('/publisher', {}, { ...env, GITHUB_CLIENT_ID: 'external-id' })).rejects.toMatchObject({ status: 404 });
		store.getAppCredentials.mockResolvedValueOnce(saved);
		await expect(route('/publisher')).rejects.toMatchObject({ status: 404 });
		await expect(route('/publisher', {}, { ...env, GITHUB_PUBLISHER: 'not/an-org' })).rejects.toMatchObject({ status: 404 });
		await expect(route('/publisher', {}, { ...env, PUBLISHER_BOOTSTRAP_KEY: 'short' })).rejects.toMatchObject({ status: 404 });
		await expect(route('/publisher', {}, { ...env, GITHUB_PUBLISHER_APP_NAME: 'n'.repeat(35) })).rejects.toMatchObject({ status: 503 });
	});

	it('posts an exact public, least-privilege manifest to the configured GitHub organization', async () => {
		const response = await portableStart();
		const html = await response.text();
		const raw = html.match(/name="manifest" value="([^"]+)"/)?.[1];
		expect(raw).toBeDefined();
		expect(JSON.parse(decodeHTML(raw!))).toEqual({
			name: 'Discussion Kit Forums',
			url: `${origin}/`,
			hook_attributes: { url: `${origin}/github/webhook`, active: true },
			redirect_url: `${origin}/publisher/complete`,
			callback_urls: [`${origin}/auth/callback`],
			setup_url: `${origin}/setup`,
			setup_on_update: true,
			request_oauth_on_install: false,
			public: true,
			default_permissions: { discussions: 'write' }
		});
		expect(html).toContain(`action="https://github.com/organizations/Pilot-Group/settings/apps/new?state=${state}"`);
		expect(html).not.toContain(bootstrapKey);
		expect(response.headers.get('Content-Security-Policy')).toContain('form-action https://github.com');
		expect(response.headers.get('Set-Cookie')).toBe(`${stateCookie}; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=Lax`);
		expect(store.createPublisherChallenge).toHaveBeenCalledExactlyOnceWith(undefined);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('rejects failed POST validation and another pending registration before making a GitHub request', async () => {
		await expect(portableStart('x'.repeat(43))).rejects.toMatchObject({ status: 403 });
		await expect(portableStart('short')).rejects.toMatchObject({ status: 403 });
		await expect(route('/publisher', { method: 'POST', headers: { Origin: 'https://other.example' } })).rejects.toMatchObject({ status: 403 });
		await expect(route('/publisher', { method: 'POST', headers: { Origin: origin }, body: '{}' })).rejects.toMatchObject({ status: 415 });
		await expect(route('/publisher', { method: 'POST', headers: { Origin: origin }, body: new URLSearchParams() })).rejects.toMatchObject({ status: 403 });
		expect(store.createPublisherChallenge).not.toHaveBeenCalled();
		store.createPublisherChallenge.mockResolvedValueOnce(null);
		await expect(portableStart()).rejects.toMatchObject({ status: 409 });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('completes one valid callback without returning or retaining the generated private key', async () => {
		fetchMock.mockResolvedValueOnce(Response.json(returned, { status: 201 }));
		const response = await route(callback, { headers: { Cookie: `other=value; ${stateCookie}` } });
		expect(response.status).toBe(303);
		expect(response.headers.get('Location')).toBe('/');
		expect(response.headers.get('Set-Cookie')).toContain('Max-Age=0');
		expect(await response.text()).toBe('');
		expect(store.consumePublisherChallenge).toHaveBeenCalledExactlyOnceWith(state, undefined);
		expect(store.saveAppCredentials).toHaveBeenCalledExactlyOnceWith(saved);
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe('https://api.github.com/app-manifests/github-conversion/conversions');
		expect(init).toMatchObject({ method: 'POST', redirect: 'manual' });
		expect(new Headers(init?.headers).has('Authorization')).toBe(false);
	});

	it('requires matching browser state, a safe callback code, and atomic challenge consumption', async () => {
		await expect(route(callback)).rejects.toMatchObject({ status: 400 });
		await expect(route('/publisher/complete?state=bad&code=auth', { headers: { Cookie: stateCookie } })).rejects.toMatchObject({ status: 400 });
		await expect(route(`/publisher/complete?state=${state}&code=%2F`, { headers: { Cookie: stateCookie } })).rejects.toMatchObject({ status: 400 });
		expect(store.consumePublisherChallenge).not.toHaveBeenCalled();
		store.consumePublisherChallenge.mockResolvedValueOnce(false);
		await expect(route(callback, { headers: { Cookie: stateCookie } })).rejects.toMatchObject({ status: 400 });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each([
		{ owner: null },
		{ owner: { login: 'different-org', type: 'Organization' } },
		{ owner: { ...returned.owner, type: 'User' } },
		{ external_url: 'https://different.example/' },
		{ public: false },
		{ permissions: { discussions: 'read' } },
		{ permissions: { ...returned.permissions, administration: 'write' } },
		{ callback_urls: `${origin}/auth/callback` },
		{ callback_urls: [`${origin}/auth/callback`, `${origin}/different`] },
		{ callback_urls: [`${origin}/bad-callback`] },
		{ callback_url: `${origin}/bad-callback` },
		{ setup_url: `${origin}/bad-setup` },
		{ hook_attributes: { url: 'https://different.example/webhook' } }
	])('rejects a mismatched app registration %o', async (changes) => {
		fetchMock.mockResolvedValueOnce(Response.json({ ...returned, ...changes }, { status: 201 }));
		await expect(route(callback, { headers: { Cookie: stateCookie } })).rejects.toMatchObject({ status: 403 });
		expect(store.saveAppCredentials).not.toHaveBeenCalled();
	});

	it.each([{ client_id: '' }, { client_secret: '' }, { slug: '' }, { webhook_secret: '' }])('rejects missing credentials %o', async (changes) => {
		fetchMock.mockResolvedValueOnce(Response.json({ ...returned, ...changes }, { status: 201 }));
		await expect(route(callback, { headers: { Cookie: stateCookie } })).rejects.toMatchObject({ status: 502 });
		expect(store.saveAppCredentials).not.toHaveBeenCalled();
	});

	it('accepts explicitly returned address fields and never overwrites a registration won by another operator', async () => {
		fetchMock.mockResolvedValueOnce(Response.json({
			...returned, external_url: origin, public: true, callback_urls: [`${origin}/auth/callback`],
			callback_url: `${origin}/auth/callback`, setup_url: `${origin}/setup`, hook_attributes: { url: `${origin}/github/webhook` }
		}, { status: 201 }));
		store.saveAppCredentials.mockResolvedValueOnce(false);
		await expect(route(callback, { headers: { Cookie: stateCookie } })).rejects.toMatchObject({ status: 409 });
		expect(store.saveAppCredentials).toHaveBeenCalledExactlyOnceWith(saved);
	});

	it('reports conversion and transport failures without exposing the provider body', async () => {
		fetchMock.mockResolvedValueOnce(Response.json({ pem: returned.pem }, { status: 422 }));
		fetchMock.mockRejectedValueOnce(new Error(returned.pem));
		for (const _response of [1, 2]) {
			await expect(route(callback, { headers: { Cookie: stateCookie } })).rejects.toMatchObject({
				status: 502, message: 'GitHub could not finish the registration. Check the GitHub App settings before starting again.'
			});
		}
		expect(store.saveAppCredentials).not.toHaveBeenCalled();
	});

	it('binds Sites bootstrap and completion to the signed-in operator and supports an owner pin', async () => {
		const headers = { Origin: origin, 'oai-authenticated-user-id': siteUserId };
		await expect(route('/publisher', {}, siteEnv)).rejects.toMatchObject({ status: 404 });
		await expect(route('/publisher', { headers }, { ...siteEnv, PUBLISHER_SITE_OWNER_ID: 'somebody-else' })).rejects.toMatchObject({ status: 404 });
		await expect(route('/publisher', { headers }, { ...siteEnv, PUBLISHER_BOOTSTRAP_KEY: bootstrapKey })).rejects.toMatchObject({ status: 404 });
		const setup = await route('/publisher', { headers }, { ...siteEnv, PUBLISHER_SITE_OWNER_ID: siteUserId });
		expect(await setup.text()).not.toContain('bootstrap_key');
		const start = await route('/publisher', { method: 'POST', headers }, siteEnv);
		expect(start.status).toBe(200);
		expect(store.createPublisherChallenge).toHaveBeenCalledExactlyOnceWith(siteUserId);
		await expect(route(callback, { headers: { Cookie: stateCookie } }, siteEnv)).rejects.toMatchObject({ status: 404 });
		fetchMock.mockResolvedValueOnce(Response.json(returned, { status: 201 }));
		await expect(route(callback, { headers: { ...headers, Cookie: stateCookie } }, siteEnv)).resolves.toMatchObject({ status: 303 });
		expect(store.consumePublisherChallenge).toHaveBeenCalledExactlyOnceWith(state, siteUserId);
	});

	it('supplies stored settings as a unit and leaves explicit settings intact', async () => {
		await expect(withPublisherCredentials(env, store as unknown as Store)).resolves.toBe(env);
		store.getAppCredentials.mockResolvedValueOnce(saved);
		await expect(withPublisherCredentials(env, store as unknown as Store)).resolves.toMatchObject(saved);
		const explicit = { ...env, GITHUB_APP_SLUG: 'a-different-app' };
		await expect(withPublisherCredentials(explicit, store as unknown as Store)).resolves.toBe(explicit);
		expect(store.getAppCredentials).toHaveBeenCalledTimes(2);
	});
});
