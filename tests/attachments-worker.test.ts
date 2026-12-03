import { beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../oauth-proxy/worker.js';

const origin = 'https://bareboat-necessities.github.io';
const proxy = 'https://uploads.example';
const uploadUrl = `${proxy}/attachments`;
const token = 'ghu_example';
const userId = 123;
const env = {
	GITHUB_REDIRECT_URI: `${origin}/community/auth/callback`,
	GITHUB_CLIENT_ID: 'cid',
	GITHUB_CLIENT_SECRET: 'secret'
};
const quotaKey = `quota/${new Date().toISOString().slice(0, 10)}/${userId}`;
const validId = '44d75214-500c-4010-8aa0-123456789abc';
const encoder = new TextEncoder();

type Metadata = { contentType?: string; contentDisposition?: string };

function makeBucket() {
	const stored = new Map<string, { bytes: Uint8Array<ArrayBuffer>; etag: string; metadata?: Metadata }>();
	let revision = 0;
	let quotaConflicts = 0;
	const get = vi.fn(async (key: string) => {
		const entry = stored.get(key);
		if (!entry) return null;
		return {
			body: new Response(entry.bytes).body!,
			size: entry.bytes.length,
			httpEtag: entry.etag,
			httpMetadata: entry.metadata,
			text: async () => new TextDecoder().decode(entry.bytes)
		};
	});
	const head = vi.fn(async (key: string) => {
		const entry = stored.get(key);
		return entry ? { size: entry.bytes.length, httpEtag: entry.etag, httpMetadata: entry.metadata } : null;
	});
	const put = vi.fn(async (
		key: string, value: string | Uint8Array<ArrayBuffer>, options?: { onlyIf?: Headers; httpMetadata?: Metadata }
	) => {
		const before = stored.get(key);
		if (key.startsWith('quota/') && quotaConflicts > 0) {
			quotaConflicts--;
			return null;
		}
		const onlyIf = options?.onlyIf;
		if (onlyIf?.get('If-None-Match') === '*' && before) return null;
		const match = onlyIf?.get('If-Match');
		if (match && before?.etag !== match) return null;
		const bytes = typeof value === 'string' ? encoder.encode(value) : value;
		stored.set(key, { bytes, etag: `"${++revision}"`, metadata: options?.httpMetadata });
		return { key };
	});
	return { stored, get, head, put, conflict: (count: number) => { quotaConflicts = count; } };
}

function uploadReq(opts: {
	name?: string;
	rawName?: string;
	body?: BodyInit | null;
	headers?: Record<string, string>;
	method?: string;
} = {}) {
	const method = opts.method ?? 'POST';
	return new Request(uploadUrl, {
		method,
		headers: {
			Origin: origin,
			Authorization: `Bearer ${token}`,
			'Content-Type': 'application/octet-stream',
			'X-Attachment-Name': opts.rawName ?? encodeURIComponent(opts.name ?? 'notes.txt'),
			...opts.headers
		},
		body: method === 'POST' ? opts.body === undefined ? 'sample' : opts.body : undefined,
		duplex: 'half'
	} as RequestInit);
}

let bucket: ReturnType<typeof makeBucket>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
	bucket = makeBucket();
	fetchMock = vi.fn(async () => Response.json({ user: { id: userId } }));
	vi.stubGlobal('fetch', fetchMock);
});

/** Expected errors have a stable code and do not leak upstream information. */
async function expectError(res: Response, status: number, error: string) {
	expect(res.status).toBe(status);
	expect(await res.json()).toEqual({ error });
}

describe('discussion attachments', () => {
	it('preserves the service landing and reports both features on health', async () => {
		const landing = await worker.fetch(new Request(proxy), env);
		expect(landing.status).toBe(200);
		expect(await landing.text()).toContain('Community GitHub sign-in');
		const health = async (settings: typeof env & { BUCKET?: typeof bucket }) => worker.fetch(new Request(`${proxy}/health`), settings);
		expect(await (await health(env)).json()).toEqual({ ready: true, attachmentsReady: false });
		expect(await (await health({ ...env, BUCKET: bucket })).json()).toEqual({ ready: true, attachmentsReady: true });
		expect((await health({ ...env, GITHUB_CLIENT_ID: '', BUCKET: bucket })).status).toBe(503);
		expect((await health({ ...env, GITHUB_CLIENT_SECRET: '' })).status).toBe(503);
		expect((await health({ ...env, GITHUB_REDIRECT_URI: '' })).status).toBe(503);
	});

	it('requires the configured forum origin and allows only the upload headers in preflight', async () => {
		const preflight = await worker.fetch(uploadReq({ method: 'OPTIONS' }), env);
		expect(preflight.status).toBe(204);
		expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(origin);
		expect(preflight.headers.get('Access-Control-Allow-Headers')).toBe('Authorization, Content-Type, X-Attachment-Name');
		await expectError(await worker.fetch(uploadReq({ headers: { Origin: 'https://other.example' } }), env), 403, 'forbidden_origin');
		await expectError(await worker.fetch(uploadReq({ method: 'GET' }), env), 405, 'method_not_allowed');
		for (const settings of [env, { ...env, BUCKET: bucket, GITHUB_CLIENT_ID: '' }, { ...env, BUCKET: bucket, GITHUB_CLIENT_SECRET: '' }]) {
			await expectError(await worker.fetch(uploadReq(), settings), 503, 'attachments_unavailable');
		}
		await expectError(await worker.fetch(uploadReq({ headers: { 'Content-Type': 'text/html' } }), { ...env, BUCKET: bucket }), 415, 'unsupported_attachment_type');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('checks that the authenticated user token belongs to the configured App', async () => {
		const res = await worker.fetch(uploadReq(), { ...env, BUCKET: bucket });
		expect(res.status).toBe(201);
		expect(res.headers.get('Cache-Control')).toBe('no-store');
		expect(res.headers.get('Access-Control-Allow-Origin')).toBe(origin);
		expect(fetchMock).toHaveBeenCalledWith('https://api.github.com/applications/cid/token', {
			method: 'POST',
			redirect: 'manual',
			headers: {
				Authorization: `Basic ${btoa('cid:secret')}`,
				Accept: 'application/vnd.github+json',
				'Content-Type': 'application/json',
				'User-Agent': 'Bareboat-Necessities-Community'
			},
			body: JSON.stringify({ access_token: token })
		});
	});

	it.each([null, 'Bearer ghp_token', 'Basic dG9rZW4=', 'Bearer ghu_'])('rejects an invalid Authorization header (%j)', async (credential) => {
		const req = uploadReq({ headers: { Authorization: credential ?? '' } });
		if (credential === null) req.headers.delete('Authorization');
		await expectError(await worker.fetch(req, { ...env, BUCKET: bucket }), 401, 'invalid_upload_session');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each([401, 404])('rejects a token denied by GitHub (%s)', async (status) => {
		fetchMock.mockResolvedValueOnce(new Response('upstream detail', { status }));
		await expectError(await worker.fetch(uploadReq(), { ...env, BUCKET: bucket }), 401, 'invalid_upload_session');
		expect(bucket.put).not.toHaveBeenCalled();
	});

	it('fails closed when GitHub is unavailable or reports an incomplete user', async () => {
		fetchMock.mockRejectedValueOnce(new Error('network'))
			.mockResolvedValueOnce(new Response('detail', { status: 429 }))
			.mockResolvedValueOnce(new Response('not JSON'))
			.mockResolvedValueOnce(Response.json({}))
			.mockResolvedValueOnce(Response.json({ user: { id: 0 } }));
		for (let scenario = 0; scenario < 5; scenario++) {
			await expectError(await worker.fetch(uploadReq(), { ...env, BUCKET: bucket }), 502, 'github_unreachable');
		}
		expect(bucket.put).not.toHaveBeenCalled();
	});

	it.each(['', '%z', '%2Fimage.jpg', 'bad%0Aname.txt', 'bad%5Cname.txt', '%20', 'a'.repeat(201), 'a'.repeat(1025)])(
		'rejects an invalid encoded filename', async (rawName) => {
			await expectError(await worker.fetch(uploadReq({ rawName }), { ...env, BUCKET: bucket }), 400, 'invalid_attachment_name');
			expect(fetchMock).not.toHaveBeenCalled();
		}
	);

	it.each(['png', 'photo.svg', 'notes.html', 'test.__proto__'])('rejects unsupported filenames (%s)', async (name) => {
		await expectError(await worker.fetch(uploadReq({ name }), { ...env, BUCKET: bucket }), 415, 'unsupported_attachment_type');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	const images: [string, Uint8Array<ArrayBuffer>, string][] = [
		['image.PNG', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), 'image/png'],
		['image.jpg', new Uint8Array([255, 216, 255]), 'image/jpeg'],
		['image.jpeg', new Uint8Array([255, 216, 255]), 'image/jpeg'],
		['image.gif', encoder.encode('GIF87a'), 'image/gif'],
		['image.gif', encoder.encode('GIF89a'), 'image/gif'],
		['image.webp', encoder.encode('RIFF....WEBP'), 'image/webp']
	];

	it.each(images)('accepts and serves valid %s inline', async (name, bytes, mimeType) => {
		const result = await worker.fetch(uploadReq({ name, body: bytes }), { ...env, BUCKET: bucket });
		expect(result.status).toBe(201);
		const attachment = await result.json();
		expect(attachment).toEqual({ url: expect.stringMatching(/^https:\/\/uploads\.example\/attachments\/[0-9a-f-]+$/), name, image: true });
		const response = await worker.fetch(new Request(attachment.url), { ...env, BUCKET: bucket });
		expect(response.status).toBe(200);
		expect(response.headers.get('Content-Type')).toBe(mimeType);
		expect(response.headers.get('Content-Disposition')).toMatch(/^inline; filename=/);
		expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
		expect(response.headers.get('Cross-Origin-Resource-Policy')).toBe('cross-origin');
		expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([...bytes]);
	});

	it.each([['image.png', '<script>'], ['image.gif', 'GIFx'], ['image.webp', 'MMMM....WEBP'], ['image.webp', 'RIFF....NOPE']])(
		'rejects misleading image bytes for %s', async (name, body) => {
			await expectError(await worker.fetch(uploadReq({ name, body }), { ...env, BUCKET: bucket }), 415, 'invalid_attachment_content');
			expect(bucket.put).not.toHaveBeenCalled();
		}
	);

	it('serves downloads with safe UTF-8 filenames and permits public HEAD and GET', async () => {
		const name = "観測 (2)'航路.gpx";
		const result = await worker.fetch(uploadReq({ name }), { ...env, BUCKET: bucket });
		expect(result.status).toBe(201);
		const { url, image } = await result.json();
		expect(image).toBe(false);
		const head = await worker.fetch(new Request(url, { method: 'HEAD' }), { ...env, BUCKET: bucket });
		expect(head.status).toBe(200);
		expect(head.headers.get('Content-Disposition')).toBe('attachment; filename="__ _2____.gpx"; filename*=UTF-8\'\'%E8%A6%B3%E6%B8%AC%20%282%29%27%E8%88%AA%E8%B7%AF.gpx');
		expect(head.headers.get('Content-Type')).toBe('application/gpx+xml');
		expect(head.headers.get('Content-Length')).toBe('6');
		expect(head.headers.get('Content-Security-Policy')).toBe("default-src 'none'; sandbox");
		expect(head.headers.get('ETag')).toBe('"2"');
		expect(await head.text()).toBe('');
		const body = await worker.fetch(new Request(url), { ...env, BUCKET: bucket });
		expect(await body.text()).toBe('sample');
	});

	it('returns 404 for absent resources and handles failed storage reads', async () => {
		const req = new Request(`${uploadUrl}/${validId}`);
		expect((await worker.fetch(req, env)).status).toBe(404);
		expect((await worker.fetch(req, { ...env, BUCKET: bucket })).status).toBe(404);
		expect((await worker.fetch(new Request(`${uploadUrl}/quota`), { ...env, BUCKET: bucket })).status).toBe(404);
		expect((await worker.fetch(new Request(req.url, { method: 'POST' }), { ...env, BUCKET: bucket })).status).toBe(404);
		bucket.get.mockRejectedValueOnce(new Error('storage'));
		expect((await worker.fetch(req, { ...env, BUCKET: bucket })).status).toBe(503);
		await bucket.put(`files/${validId}`, 'legacy');
		const fallback = await worker.fetch(req, { ...env, BUCKET: bucket });
		expect(fallback.headers.get('Content-Type')).toBe('application/octet-stream');
		expect(fallback.headers.get('Content-Disposition')).toBe('attachment');
		await bucket.put(`files/${validId}`, 'legacy', { httpMetadata: {} });
		expect((await worker.fetch(req, { ...env, BUCKET: bucket })).headers.get('Content-Type')).toBe('application/octet-stream');
	});

	it('rejects missing, empty, or oversized bodies without writing storage', async () => {
		for (const body of [null, new Uint8Array()]) {
			await expectError(await worker.fetch(uploadReq({ body }), { ...env, BUCKET: bucket }), 400, 'empty_attachment');
		}
		await expectError(await worker.fetch(uploadReq({ headers: { 'Content-Length': '10485761' } }), { ...env, BUCKET: bucket }), 413, 'attachment_too_large');
		await expectError(await worker.fetch(uploadReq({ body: new Uint8Array(10485761) }), { ...env, BUCKET: bucket }), 413, 'attachment_too_large');
		expect(bucket.put).not.toHaveBeenCalled();
	});

	it('retries a conditional quota write so simultaneous uploads both consume capacity', async () => {
		bucket.conflict(1);
		const results = await Promise.all([worker.fetch(uploadReq(), { ...env, BUCKET: bucket }), worker.fetch(uploadReq(), { ...env, BUCKET: bucket })]);
		expect(results.map((res) => res.status)).toEqual([201, 201]);
		const quota = await bucket.get(quotaKey);
		expect(JSON.parse(await quota!.text())).toEqual({ files: 2, bytes: 12 });
		expect(bucket.put.mock.calls.some(([key, , options]) => key === quotaKey && options?.onlyIf?.has('If-Match'))).toBe(true);
	});

	it.each([{ files: 12, bytes: 0 }, { files: 1, bytes: 50 * 1024 * 1024 }])('enforces the per-account daily quota (%j)', async (quota) => {
		await bucket.put(quotaKey, JSON.stringify(quota));
		await expectError(await worker.fetch(uploadReq(), { ...env, BUCKET: bucket }), 429, 'attachment_quota_exceeded');
		expect(bucket.stored.size).toBe(1);
	});

	it('reports conditional conflicts and storage exceptions without claiming success', async () => {
		bucket.conflict(4);
		await expectError(await worker.fetch(uploadReq(), { ...env, BUCKET: bucket }), 503, 'attachment_storage_error');
		bucket.put.mockImplementationOnce(async () => { throw new Error('not public'); });
		await expectError(await worker.fetch(uploadReq(), { ...env, BUCKET: bucket }), 503, 'attachment_storage_error');
	});
});
