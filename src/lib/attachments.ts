const maxBytes = 10 * 1024 * 1024;
const extensions = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.pdf', '.zip', '.txt', '.log', '.csv', '.gpx'];
export const attachmentAccept = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', ...extensions].join(',');

const uploadErrors: Record<number, string> = {
	401: 'Sign in to GitHub again and retry.',
	403: 'Your GitHub account cannot upload files to this forum.',
	413: 'The file is larger than 10 MiB.',
	415: 'This file type is unsupported or the file content does not match its extension.',
	429: 'The upload limit was reached. Try again later.'
};

export interface Attachment {
	url: string;
	name: string;
	image: boolean;
}

export function attachmentEndpoint(configuredUrl: string): URL | null {
	try {
		const url = new URL(configuredUrl);
		return url.protocol === 'https:' && url.href === `${url.origin}/attachments` ? url : null;
	} catch {
		return null;
	}
}

export async function uploadAttachment(endpoint: URL, token: string, file: File, signal: AbortSignal): Promise<Attachment> {
	if (!file.size) throw new Error('The file is empty.');
	if (file.size > maxBytes) throw new Error(uploadErrors[413]);
	if (!extensions.some((extension) => file.name.toLowerCase().endsWith(extension))) {
		throw new Error('This file type is unsupported.');
	}

	let response: Response;
	try {
		response = await fetch(endpoint.href, {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${token}`,
				'Content-Type': 'application/octet-stream',
				'X-Attachment-Name': encodeURIComponent(file.name)
			},
			body: file,
			credentials: 'omit',
			redirect: 'error',
			signal
		});
	} catch {
		throw new Error('Could not reach the attachment service. Try again.');
	}
	if (response.status !== 201) {
		throw new Error(uploadErrors[response.status] ?? 'Could not upload the file. Try again.');
	}
	const result = await response.json().catch(() => null) as Partial<Attachment> | null;
	const base = `${endpoint.origin}/attachments/`;
	const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
	if (
		typeof result?.url !== 'string' || !result.url.startsWith(base) || !uuid.test(result.url.slice(base.length)) ||
		typeof result.name !== 'string' || !result.name.trim() || typeof result.image !== 'boolean'
	) {
		throw new Error('The attachment service returned an invalid file link.');
	}
	return { url: result.url, name: result.name, image: result.image };
}

function attachmentMarkdown({ name, url, image }: Attachment): string {
	const label = name.replace(/\p{Cc}/gu, ' ').replace(/[\\\[\]`*_~<>|&]/g, '\\$&').trim();
	return `${image ? '!' : ''}[${label}](${url})`;
}

export function appendAttachments(draft: string, attachments: Attachment[]): string {
	if (!attachments.length) return draft;
	const separator = !draft || draft.endsWith('\n\n') ? '' : draft.endsWith('\n') ? '\n' : '\n\n';
	return draft + separator + attachments.map(attachmentMarkdown).join('\n\n') + '\n';
}
