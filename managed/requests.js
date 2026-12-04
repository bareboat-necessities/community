const forumPath = /^\/f\/([a-z\d][a-z\d-]{0,38})\/([a-z\d_.-]{1,100})(\/.*)?$/i;
export const shellBase = '/__discussion_kit_forum__';

export class RequestError extends Error {
	/** @param {number} status @param {string} message */
	constructor(status, message) {
		super(message);
		this.status = status;
	}
}

/** @param {string} path */
export function routeForum(path) {
	const match = forumPath.exec(path);
	if (!match || match[2] === '.' || match[2] === '..') return null;
	const [, owner, repo, suffix = '/'] = match;
	return { owner, repo, suffix, basePath: `/f/${owner}/${repo}` };
}

/** @param {unknown} raw @param {string} origin */
export function returnPath(raw, origin) {
	if (typeof raw !== 'string' || !raw.startsWith('/') || raw.length > 2048 || /[\\\r\n]/.test(raw)) return '/';
	const url = new URL(raw, origin);
	if (url.origin !== origin || url.pathname.startsWith('//')) return '/';
	const forum = routeForum(url.pathname);
	if (forum && !forum.suffix.startsWith('/api/') && !forum.suffix.startsWith('/_app/')) {
		return `${url.pathname}${url.search}${url.hash}`;
	}
	return url.pathname === '/setup' ? `${url.pathname}${url.search}` : '/';
}

/** @param {unknown} value */
export function positiveId(value) {
	if (typeof value === 'string' && !/^[1-9]\d*$/.test(value)) return null;
	const id = typeof value === 'string' ? Number(value) : value;
	return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** @param {Request} request @param {number} [limit] */
export async function readBody(request, limit = 96 * 1024) {
	if (Number(request.headers.get('Content-Length')) > limit) throw new RequestError(413, 'The request is too large.');
	const reader = request.body?.getReader();
	if (!reader) throw new RequestError(400, 'A request body is required.');
	const buffer = new Uint8Array(limit);
	let length = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) return buffer.subarray(0, length);
		if (length + value.length > limit) {
			await reader.cancel();
			throw new RequestError(413, 'The request is too large.');
		}
		buffer.set(value, length);
		length += value.length;
	}
}

/** @param {Uint8Array} bytes @returns {unknown} */
export function parseJson(bytes) {
	try {
		return JSON.parse(new TextDecoder().decode(bytes));
	} catch {
		throw new RequestError(400, 'The request contains invalid JSON.');
	}
}

/** @param {Request} request @param {string} origin */
export function requireWriteOrigin(request, origin) {
	if (request.headers.get('Origin') !== origin) throw new RequestError(403, 'Open the forum and try again.');
}

/** @param {Request} request @param {Uint8Array<ArrayBuffer>} body @param {string} secret */
export async function requireWebhookSignature(request, body, secret) {
	const signature = request.headers.get('x-hub-signature-256');
	if (!secret || !signature || !/^sha256=[\da-f]{64}$/.test(signature)) throw new RequestError(403, 'Invalid webhook signature.');
	const bytes = Uint8Array.from(signature.slice(7).match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
	const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
	if (!(await crypto.subtle.verify('HMAC', key, bytes, body))) throw new RequestError(403, 'Invalid webhook signature.');
}
