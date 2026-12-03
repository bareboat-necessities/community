import { forumConfig } from '$lib/config';

export interface DiscussionDraft {
	title: string;
	body: string;
	sectionChoice: string;
	topicChoice: string | null;
	entryTopic: string | null;
}

const memory = new Map<string, DiscussionDraft | null>();

function storageKey(login: string): string {
	const { owner, name } = forumConfig.repo;
	return `dk:discussion-draft:v1:${owner.toLowerCase()}/${name.toLowerCase()}:${encodeURIComponent(login.toLowerCase())}`;
}

export function readDiscussionDraft(login: string): DiscussionDraft | null {
	const key = storageKey(login);
	const pending = memory.get(key);
	if (pending !== undefined) return pending && { ...pending };
	try {
		const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<DiscussionDraft> | null;
		if (
			typeof saved?.title !== 'string' ||
			typeof saved.body !== 'string' ||
			typeof saved.sectionChoice !== 'string' ||
			(saved.topicChoice !== null && typeof saved.topicChoice !== 'string') ||
			(saved.entryTopic !== null && typeof saved.entryTopic !== 'string')
		) return null;
		return saved as DiscussionDraft;
	} catch {
		return null;
	}
}

function writeDraft(login: string, draft: DiscussionDraft | null): void {
	const key = storageKey(login);
	try {
		if (draft === null) localStorage.removeItem(key);
		else localStorage.setItem(key, JSON.stringify(draft));
	} catch {
		// Keep edits or an explicit clear for this tab when storage is unavailable.
		memory.set(key, draft && { ...draft });
		return;
	}
	memory.delete(key);
}

export function saveDiscussionDraft(login: string, draft: DiscussionDraft): void {
	const hasContent = draft.title.trim() || draft.body.trim() || draft.sectionChoice || draft.topicChoice !== null;
	writeDraft(login, hasContent ? draft : null);
}

export function clearDiscussionDraft(login: string): void {
	writeDraft(login, null);
}
