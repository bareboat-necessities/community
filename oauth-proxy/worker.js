/**
 * Exchange a GitHub App authorization code for the visitor's user access token.
 * The client secret is a Worker secret and is never sent to the browser.
 *
 * @typedef {{ GITHUB_CLIENT_ID: string, GITHUB_CLIENT_SECRET: string, GITHUB_REDIRECT_URI: string }} Env
 */
const oauthErrors = new Set([
	'incorrect_client_credentials',
	'redirect_uri_mismatch',
	'bad_verification_code',
	'bad_code_verifier',
	'unverified_user_email'
]);

export default {
	/**
	 * @param {Request} request
	 * @param {Env} env
	 * @returns {Promise<Response>}
	 */
	async fetch(request, env) {
		let callback;
		try {
			callback = new URL(env.GITHUB_REDIRECT_URI);
		} catch {
			return new Response('GitHub sign-in is unavailable.', { status: 503 });
		}

		const origin = request.headers.get('Origin');
		const cors = new Headers({ Vary: 'Origin', 'Cache-Control': 'no-store' });
		/** @param {unknown} body @param {number} status */
		const json = (body, status) => Response.json(body, { status, headers: cors });

		if (origin !== callback.origin) return json({ error: 'forbidden_origin' }, 403);
		cors.set('Access-Control-Allow-Origin', origin);
		if (request.method === 'OPTIONS') {
			cors.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
			cors.set('Access-Control-Allow-Headers', 'Content-Type');
			return new Response(null, { status: 204, headers: cors });
		}
		if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
		if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
			return json({ error: 'sign_in_unavailable' }, 503);
		}

		let input;
		try {
			input = await request.json();
		} catch {
			return json({ error: 'invalid_json' }, 400);
		}
		if (
			typeof input?.code !== 'string' ||
			!input.code.trim() ||
			input.code.length > 512 ||
			typeof input.code_verifier !== 'string' ||
			!/^[A-Za-z0-9._~-]{43,128}$/.test(input.code_verifier) ||
			input.redirect_uri !== callback.href
		) {
			return json({ error: 'invalid_exchange' }, 400);
		}

		const form = new URLSearchParams({
			client_id: env.GITHUB_CLIENT_ID,
			client_secret: env.GITHUB_CLIENT_SECRET,
			code: input.code,
			code_verifier: input.code_verifier,
			redirect_uri: callback.href
		}).toString();
		let response;
		try {
			response = await fetch('https://github.com/login/oauth/access_token', {
				method: 'POST',
				headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
				redirect: 'manual',
				body: form
			});
		} catch {
			return json({ error: 'github_unreachable' }, 502);
		}
		if (!response.ok) return json({ error: 'github_http_error', upstream_status: response.status }, 502);

		let data;
		try {
			data = await response.json();
		} catch {
			return json({ error: 'github_invalid_response' }, 502);
		}
		if (typeof data?.access_token === 'string' && data.access_token) {
			return json({ access_token: data.access_token }, 200);
		}
		return json({ error: oauthErrors.has(data?.error) ? data.error : 'exchange_failed' }, 400);
	}
};
