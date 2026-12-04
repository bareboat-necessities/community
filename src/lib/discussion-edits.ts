import { readCache, writeCache } from './cache';
import { auth } from './github/auth.svelte';
import type { DiscussionEdit, DiscussionListItem } from './github/types';

type SavedEdit = { id: string; fields: DiscussionEdit };
type Revision = Pick<DiscussionListItem, 'lastEditedAt' | 'updatedAt'>;
const currentEdits = new Map<number, SavedEdit>();
let cacheAccount: string | undefined;

function activeEdits() {
	const account = auth.viewer?.login;
	if (account !== cacheAccount) {
		currentEdits.clear();
		cacheAccount = account;
	}
	return account ? currentEdits : null;
}

function cacheKey(number: number) {
	return `confirmed-discussion-edit:${number}`;
}

function newerRevision(candidate: Revision, previous: Revision) {
	const date = Date.parse(candidate.lastEditedAt ?? candidate.updatedAt ?? '');
	const priorDate = Date.parse(previous.lastEditedAt ?? previous.updatedAt ?? '');
	return date > priorDate || (date === priorDate && Date.parse(candidate.updatedAt ?? '') > Date.parse(previous.updatedAt ?? ''));
}

export function rememberDiscussionEdit(discussion: Pick<DiscussionListItem, 'number' | 'id'>, fields: DiscussionEdit) {
	const edits = activeEdits();
	if (!edits) return;
	const existing = savedEdit(discussion.number);
	if (existing?.id === discussion.id && newerRevision(existing.fields, fields)) return;
	const edit = { id: discussion.id, fields };
	edits.set(discussion.number, edit);
	try {
		writeCache(cacheKey(discussion.number), edit);
	} catch {
		// Keep the confirmed edit in memory when browser storage is blocked.
	}
}

function savedEdit(number: number) {
	const edits = activeEdits();
	if (!edits) return null;
	try {
		return edits.get(number) ?? readCache<SavedEdit>(cacheKey(number));
	} catch {
		return null;
	}
}

/** Preserve a confirmed edit while the archive or a read request still has an earlier revision. */
export function applyDiscussionEdit<T extends DiscussionListItem>(discussion: T): T {
	const edit = savedEdit(discussion.number);
	if (!edit || edit.id !== discussion.id) return discussion;
	const { fields } = edit;
	if (newerRevision(discussion, fields)) return discussion;
	const updatedAt = Date.parse(discussion.updatedAt ?? '') > Date.parse(fields.updatedAt ?? '')
		? discussion.updatedAt
		: fields.updatedAt;
	return { ...discussion, ...fields, updatedAt };
}
