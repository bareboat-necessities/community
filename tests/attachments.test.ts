import { afterEach, describe, expect, it, vi } from 'vitest';
import { appendAttachments, attachmentEndpoint, uploadAttachment } from '../src/lib/attachments';

const service = new URL('https://files.example/attachments');
const fileLink = `${service.href}/8c623fe2-cc84-427a-94ef-92c185ace012`;
const signal = new AbortController().signal;
const token = 'fake-github-token';
const sample = new File(['screenshot'], 'Chart [port] é.PNG');
const attachment = { name: sample.name, image: true, url: fileLink };

function mockResponse(status: number, result: unknown) {
	const fetchMock = vi.fn().mockResolvedValue({ status, json: async () => result });
	vi.stubGlobal('fetch', fetchMock);
	return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe('attachmentEndpoint', () => {
	it('accepts the configured HTTPS attachments endpoint', () => {
		expect(attachmentEndpoint(service.href)?.href).toBe(service.href);
	});

	it.each([
		'', 'http://files.example/attachments', 'https://files.example/exchange',
		'https://files.example/attachments?other=1', 'https://user:password@files.example/attachments'
	])('rejects %j and keeps attachments disabled', (url) => {
		expect(attachmentEndpoint(url)).toBeNull();
	});
});

describe('uploadAttachment', () => {
	it('posts a raw file with encoded filename, bearer authorization and redirects disabled', async () => {
		const fetchMock = mockResponse(201, attachment);
		expect(await uploadAttachment(service, token, sample, signal)).toEqual(attachment);
		expect(fetchMock).toHaveBeenCalledWith(service.href, {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${token}`,
				'Content-Type': 'application/octet-stream',
				'X-Attachment-Name': 'Chart%20%5Bport%5D%20%C3%A9.PNG'
			},
			body: sample,
			credentials: 'omit',
			redirect: 'error',
			signal
		});
	});

	it.each<[File, string]>([
		[new File([], 'empty.png'), 'The file is empty.'],
		[new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.zip'), 'The file is larger than 10 MiB.'],
		[new File(['<svg></svg>'], 'drawing.svg'), 'This file type is unsupported.']
	])('rejects unsupported input before networking', async (file, message) => {
		const fetchMock = mockResponse(201, attachment);
		await expect(uploadAttachment(service, token, file, signal)).rejects.toThrow(message);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each<[number, string]>([
		[401, 'Sign in to GitHub again and retry.'],
		[403, 'Your GitHub account cannot upload files to this forum.'],
		[413, 'The file is larger than 10 MiB.'],
		[415, 'This file type is unsupported or the file content does not match its extension.'],
		[429, 'The upload limit was reached. Try again later.'],
		[500, 'Could not upload the file. Try again.']
	])('maps HTTP %i to a message without exposing the server response', async (status, message) => {
		mockResponse(status, { error: 'debugging data' });
		await expect(uploadAttachment(service, token, sample, signal)).rejects.toThrow(message);
	});

	it('reports a connection failure without echoing exception details', async () => {
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network diagnostic')));
		await expect(uploadAttachment(service, token, sample, signal)).rejects.toThrow('Could not reach the attachment service. Try again.');
	});

	it.each([
		null,
		{ ...attachment, url: 'https://other.example/attachments/8c623fe2-cc84-427a-94ef-92c185ace012' },
		{ ...attachment, url: `${fileLink}?unsafe=1` },
		{ ...attachment, url: 'javascript:alert(1)' },
		{ ...attachment, name: null },
		{ ...attachment, name: ' ' },
		{ ...attachment, image: 'true' }
	])('rejects a malformed result', async (result) => {
		mockResponse(201, result);
		await expect(uploadAttachment(service, token, sample, signal)).rejects.toThrow('The attachment service returned an invalid file link.');
	});

	it('rejects a non-JSON body', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 201, json: async () => { throw new SyntaxError(); } }));
		await expect(uploadAttachment(service, token, sample, signal)).rejects.toThrow('The attachment service returned an invalid file link.');
	});
});

describe('appendAttachments', () => {
	it('preserves draft content when all attachments failed', () => {
		expect(appendAttachments('kept draft', [])).toBe('kept draft');
	});

	it.each(['', 'existing text', 'existing text\n', 'existing text\n\n'])('appends with paragraph spacing after %j', (draft) => {
		const result = appendAttachments(draft, [attachment, { name: 'Trip\nLog.csv', image: false, url: fileLink }]);
		const prefix = draft ? 'existing text\n\n' : '';
		expect(result).toBe(`${prefix}![Chart \\[port\\] é.PNG](${fileLink})\n\n[Trip Log.csv](${fileLink})\n`);
	});
});
