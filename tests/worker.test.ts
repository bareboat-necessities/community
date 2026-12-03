import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import worker from '../oauth-proxy/worker.js';

const origin = 'https://bareboat-necessities.github.io';
const env = {
	GITHUB_REDIRECT_URI: `${origin}/community/auth/callback`,
	GITHUB_CLIENT_ID: 'cid',
	GITHUB_CLIENT_SECRET: 'secret'
};
const payload = {
	code: 'abc',
	code_verifier: 'V'.repeat(43),
	redirect_uri: env.GITHUB_REDIRECT_URI
};

const req = (opts: { method?: string; origin?: string | null; body?: unknown } = {}) =>
	new Request('https://proxy.example', {
		method: opts.method ?? 'POST',
		headers: opts.origin ? { Origin: opts.origin } : {},
		body:
			opts.method === 'OPTIONS' || opts.method === 'GET'
				? undefined
				: typeof opts.body === 'string'
					? opts.body
					: JSON.stringify(opts.body ?? payload)
	});

let fetchMock: Mock;
beforeEach(() => {
	fetchMock = vi.fn();
	vi.stubGlobal('fetch', fetchMock);
});

describe('GitHub App token exchange', () => {
	it('answers preflight for the registered callback origin only', async () => {
		const res = await worker.fetch(req({ method: 'OPTIONS', origin }), env);
		expect(res.status).toBe(204);
		expect(res.headers.get('Access-Control-Allow-Origin')).toBe(origin);
		expect(res.headers.get('Access-Control-Allow-Headers')).toBe('Content-Type');

		const unknown = await worker.fetch(req({ method: 'OPTIONS', origin: 'https://evil.example' }), env);
		expect(unknown.status).toBe(403);
		expect(unknown.headers.get('Access-Control-Allow-Origin')).toBeNull();
	});

	it('rejects calls from missing/other origins or with a non-POST method', async () => {
		expect((await worker.fetch(req({}), env)).status).toBe(403);
		expect((await worker.fetch(req({ origin: `${origin}.evil.example` }), env)).status).toBe(403);
		expect((await worker.fetch(req({ method: 'GET', origin }), env)).status).toBe(405);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('fails closed if required runtime settings are unavailable', async () => {
		for (const setting of ['GITHUB_REDIRECT_URI', 'GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET']) {
			expect((await worker.fetch(req({ origin }), { ...env, [setting]: '' })).status).toBe(503);
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each([
		'not json',
		'null',
		{},
		{ ...payload, code: 42 },
		{ ...payload, code: '' },
		{ ...payload, code: 'C'.repeat(513) },
		{ ...payload, code_verifier: null },
		{ ...payload, code_verifier: 'too-short' },
		{ ...payload, code_verifier: '!'.repeat(43) },
		{ ...payload, redirect_uri: `${env.GITHUB_REDIRECT_URI}/different` }
	])('does not exchange invalid inputs', async (body) => {
		expect((await worker.fetch(req({ origin, body }), env)).status).toBe(400);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('forwards the PKCE verifier and exact callback and returns only the access token', async () => {
		fetchMock.mockResolvedValue({
			ok: true,
			json: async () => ({ access_token: 'ghu_token', refresh_token: 'not-for-the-browser' })
		});
		const res = await worker.fetch(req({ origin }), env);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ access_token: 'ghu_token' });
		expect(res.headers.get('Access-Control-Allow-Origin')).toBe(origin);
		expect(res.headers.get('Cache-Control')).toBe('no-store');
		const [url, options] = fetchMock.mock.calls[0];
		expect(url).toBe('https://github.com/login/oauth/access_token');
		expect(options.redirect).toBe('manual');
		expect(options.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
		expect(Object.fromEntries(new URLSearchParams(options.body))).toEqual({
			...payload, client_id: 'cid', client_secret: 'secret'
		});
	});

	it('reports transport, HTTP, and upstream parsing errors without exposing details', async () => {
		fetchMock.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({ ok: false, status: 403 })
			.mockResolvedValueOnce({ ok: true, json: async () => { throw new Error('bad payload'); } });
		for (const expected of [
			{ error: 'github_unreachable' },
			{ error: 'github_http_error', upstream_status: 403 },
			{ error: 'github_invalid_response' }
		]) {
			const res = await worker.fetch(req({ origin }), env);
			expect(res.status).toBe(502);
			expect(await res.json()).toEqual(expected);
		}
	});

	it.each([null, { error: 'unexpected', error_description: 'hidden' }, { access_token: '' }])
		('does not return data from a rejected code exchange', async (data) => {
			fetchMock.mockResolvedValue({ ok: true, json: async () => data });
			const res = await worker.fetch(req({ origin }), env);
			expect(res.status).toBe(400);
			expect(await res.json()).toEqual({ error: 'exchange_failed' });
		});

	it('returns known provider errors without forwarding provider details', async () => {
		fetchMock.mockResolvedValue({
			ok: true,
			json: async () => ({ error: 'bad_verification_code', error_description: 'hidden' })
		});
		const res = await worker.fetch(req({ origin }), env);
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ error: 'bad_verification_code' });
	});
});
