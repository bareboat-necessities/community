/**
 * Exchange a GitHub App authorization code for the visitor's user access token.
 * The client secret is a Worker secret and is never sent to the browser.
 *
 * @typedef {{ size: number, httpEtag: string, httpMetadata?: { contentType?: string, contentDisposition?: string } }} StoredMetadata
 * @typedef {StoredMetadata & { body: ReadableStream<Uint8Array>, text: () => Promise<string> }} StoredObject
 * @typedef {{ get: (key: string) => Promise<StoredObject | null>, head: (key: string) => Promise<StoredMetadata | null>, put: (key: string, value: string | Uint8Array<ArrayBuffer>, options?: { onlyIf?: Headers, httpMetadata?: StoredMetadata['httpMetadata'] }) => Promise<unknown> }} Bucket
 * @typedef {{ GITHUB_CLIENT_ID: string, GITHUB_CLIENT_SECRET: string, GITHUB_REDIRECT_URI: string, BUCKET?: Bucket }} Env
 */
const oauthErrors = new Set([
	'incorrect_client_credentials',
	'redirect_uri_mismatch',
	'bad_verification_code',
	'bad_code_verifier',
	'unverified_user_email'
]);

const attachmentLimit = 10 * 1024 * 1024;
const dailyByteLimit = 50 * 1024 * 1024;
const dailyFileLimit = 12;
const encoder = new TextEncoder();

/** @param {Uint8Array} bytes @param {Uint8Array | number[]} prefix @param {number} [offset] */
function startsWithBytes(bytes, prefix, offset = 0) {
	return prefix.every((byte, index) => bytes[offset + index] === byte);
}

/** @param {Uint8Array} bytes @param {string} prefix @param {number} [offset] */
function startsWithText(bytes, prefix, offset) {
	return startsWithBytes(bytes, encoder.encode(prefix), offset);
}

/** @type {Record<string, { type: string, signature?: (bytes: Uint8Array) => boolean }>} */
const attachmentTypes = {
	png: { type: 'image/png', signature: (bytes) => startsWithBytes(bytes, [137, 80, 78, 71, 13, 10, 26, 10]) },
	jpg: { type: 'image/jpeg', signature: (bytes) => startsWithBytes(bytes, [255, 216, 255]) },
	jpeg: { type: 'image/jpeg', signature: (bytes) => startsWithBytes(bytes, [255, 216, 255]) },
	gif: { type: 'image/gif', signature: (bytes) => startsWithText(bytes, 'GIF87a') || startsWithText(bytes, 'GIF89a') },
	webp: { type: 'image/webp', signature: (bytes) => startsWithText(bytes, 'RIFF') && startsWithText(bytes, 'WEBP', 8) },
	pdf: { type: 'application/pdf' },
	zip: { type: 'application/zip' },
	txt: { type: 'text/plain; charset=utf-8' },
	log: { type: 'text/plain; charset=utf-8' },
	csv: { type: 'text/csv; charset=utf-8' },
	gpx: { type: 'application/gpx+xml' }
};

class AttachmentError extends Error {
	/** @param {number} status @param {string} code */
	constructor(status, code) {
		super(code);
		this.status = status;
	}
}

/** @param {string | null} header */
function attachmentName(header) {
	if (!header || header.length > 1024) throw new AttachmentError(400, 'invalid_attachment_name');
	const name = decodeURIComponent(header).normalize('NFC');
	if (!name.trim() || name.length > 200 || /[\x00-\x1f\x7f/\\]/.test(name)) {
		throw new AttachmentError(400, 'invalid_attachment_name');
	}
	return name;
}

/** @param {Request} request @param {Env} env */
async function attachmentUser(request, env) {
	const token = /^Bearer (ghu_[A-Za-z0-9_-]{1,256})$/.exec(request.headers.get('Authorization') ?? '')?.[1];
	if (!token) throw new AttachmentError(401, 'invalid_upload_session');
	try {
		const verification = await fetch(`https://api.github.com/applications/${encodeURIComponent(env.GITHUB_CLIENT_ID)}/token`, {
			method: 'POST',
			redirect: 'manual',
			headers: {
				Authorization: `Basic ${btoa(`${env.GITHUB_CLIENT_ID}:${env.GITHUB_CLIENT_SECRET}`)}`,
				Accept: 'application/vnd.github+json',
				'Content-Type': 'application/json',
				'User-Agent': 'Bareboat-Necessities-Community'
			},
			body: JSON.stringify({ access_token: token })
		});
		if (verification.status === 404 || verification.status === 401) {
			throw new AttachmentError(401, 'invalid_upload_session');
		}
		if (!verification.ok) throw new Error('GitHub token check failed');
		const { user } = await verification.json();
		if (!Number.isSafeInteger(user?.id) || user.id <= 0) throw new Error('Invalid GitHub token response');
		return user.id;
	} catch (error) {
		if (error instanceof AttachmentError) throw error;
		throw new AttachmentError(502, 'github_unreachable');
	}
}

/** @param {Request} request */
async function readAttachment(request) {
	const declaredLength = Number(request.headers.get('Content-Length'));
	if (declaredLength > attachmentLimit) throw new AttachmentError(413, 'attachment_too_large');
	const reader = request.body?.getReader();
	if (!reader) throw new AttachmentError(400, 'empty_attachment');
	/** @type {Uint8Array[]} */
	const chunks = [];
	let size = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > attachmentLimit) {
				await reader.cancel();
				throw new AttachmentError(413, 'attachment_too_large');
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}
	if (!size) throw new AttachmentError(400, 'empty_attachment');
	const bytes = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return bytes;
}

/** @param {Bucket} bucket @param {number} user @param {number} bytes */
async function reserveAttachmentQuota(bucket, user, bytes) {
	const today = new Date().toISOString().slice(0, 10);
	const key = `quota/${today}/${user}`;
	for (let attempt = 0; attempt < 4; attempt++) {
		const previous = await bucket.get(key);
		const quota = previous ? JSON.parse(await previous.text()) : { files: 0, bytes: 0 };
		const next = { files: quota.files + 1, bytes: quota.bytes + bytes };
		if (next.files > dailyFileLimit || next.bytes > dailyByteLimit) {
			throw new AttachmentError(429, 'attachment_quota_exceeded');
		}
		const onlyIf = new Headers(previous ? { 'If-Match': previous.httpEtag } : { 'If-None-Match': '*' });
		if (await bucket.put(key, JSON.stringify(next), { onlyIf })) return;
	}
	throw new AttachmentError(503, 'attachment_storage_error');
}

/** @param {Request} request @param {Env} env @param {Headers} cors */
async function uploadAttachment(request, env, cors) {
	const json = (/** @type {unknown} */ body, /** @type {number} */ status) => Response.json(body, { status, headers: cors });
	if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
	if (!env.BUCKET || !env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) return json({ error: 'attachments_unavailable' }, 503);
	if (request.headers.get('Content-Type') !== 'application/octet-stream') return json({ error: 'unsupported_attachment_type' }, 415);
	try {
		const name = attachmentName(request.headers.get('X-Attachment-Name'));
		const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
		if (!name.includes('.') || !Object.hasOwn(attachmentTypes, extension)) {
			throw new AttachmentError(415, 'unsupported_attachment_type');
		}
		const spec = attachmentTypes[extension];
		const user = await attachmentUser(request, env);
		const bytes = await readAttachment(request);
		const image = Boolean(spec.signature);
		if (spec.signature && !spec.signature(bytes)) throw new AttachmentError(415, 'invalid_attachment_content');
		await reserveAttachmentQuota(env.BUCKET, user, bytes.byteLength);
		const id = crypto.randomUUID();
		const asciiName = name.replace(/[^\w .-]/g, '_');
		const encodedName = encodeURIComponent(name).replace(/[!'()*]/g, (character) => '%' + character.charCodeAt(0).toString(16));
		const contentDisposition = `${image ? 'inline' : 'attachment'}; filename="${asciiName}"; filename*=UTF-8''${encodedName}`;
		await env.BUCKET.put(`files/${id}`, bytes, { httpMetadata: { contentType: spec.type, contentDisposition } });
		return json({ url: new URL(`/attachments/${id}`, request.url).href, name, image }, 201);
	} catch (error) {
		if (error instanceof AttachmentError) return json({ error: error.message }, error.status);
		if (error instanceof URIError) return json({ error: 'invalid_attachment_name' }, 400);
		return json({ error: 'attachment_storage_error' }, 503);
	}
}

/** @param {Request} request @param {Env} env @param {string} id */
async function serveAttachment(request, env, id) {
	if (!env.BUCKET) return new Response(null, { status: 404 });
	try {
		const key = `files/${id}`;
		const object = request.method === 'HEAD' ? await env.BUCKET.head(key) : await env.BUCKET.get(key);
		if (!object) return new Response(null, { status: 404 });
		const headers = {
			'Content-Type': object.httpMetadata?.contentType ?? 'application/octet-stream',
			'Content-Disposition': object.httpMetadata?.contentDisposition ?? 'attachment',
			'Content-Length': String(object.size),
			'Cache-Control': 'public, max-age=86400, immutable',
			'Content-Security-Policy': "default-src 'none'; sandbox",
			'Cross-Origin-Resource-Policy': 'cross-origin',
			'X-Content-Type-Options': 'nosniff',
			ETag: object.httpEtag
		};
		return new Response('body' in object ? /** @type {StoredObject} */ (object).body : null, { headers });
	} catch {
		return new Response(null, { status: 503 });
	}
}

export default {
	/**
	 * @param {Request} request
	 * @param {Env} env
	 * @returns {Promise<Response>}
	 */
	async fetch(request, env) {
		const { pathname } = new URL(request.url);
		if (pathname === '/health' && request.method === 'GET') {
			const ready = Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET && env.GITHUB_REDIRECT_URI);
			return Response.json({ ready, attachmentsReady: ready && Boolean(env.BUCKET) }, {
				status: ready ? 200 : 503,
				headers: { 'Cache-Control': 'no-store' }
			});
		}
		const attachment = /^\/attachments\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.exec(pathname);
		if (attachment && (request.method === 'GET' || request.method === 'HEAD')) {
			return serveAttachment(request, env, attachment[1]);
		}
		const isUpload = pathname === '/attachments';
		if (pathname !== '/' && pathname !== '/exchange' && !isUpload) return new Response(null, { status: 404 });
		if (pathname === '/' && request.method === 'GET' && !request.headers.has('Origin')) {
			return new Response('Bareboat Necessities Community GitHub sign-in', {
				headers: { 'Content-Type': 'text/plain; charset=utf-8' }
			});
		}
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
			cors.set('Access-Control-Allow-Headers', isUpload ? 'Authorization, Content-Type, X-Attachment-Name' : 'Content-Type');
			return new Response(null, { status: 204, headers: cors });
		}
		if (isUpload) return uploadAttachment(request, env, cors);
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
