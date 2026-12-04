import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiscussionEdit, DiscussionListItem } from '$lib/github/types';

const { auth, mockConfig } = vi.hoisted(() => ({
	auth: { viewer: null as { login: string } | null },
	mockConfig: { repo: { owner: 'example', name: 'forum' }, cache: { enabled: true, ttlSeconds: 300 } }
}));
vi.mock('$lib/config', () => ({ forumConfig: mockConfig }));
vi.mock('$lib/github/auth.svelte', () => ({ auth }));

const createdAt = '2026-11-01T12:00:00Z';
const editedAt = '2026-11-01T13:00:00Z';
const later = '2026-11-01T14:00:00Z';
const category = { id: 'general', name: 'General', slug: 'general', emojiHTML: '', description: null, isAnswerable: false };
const original: DiscussionListItem = {
	id: 'discussion-5', number: 5, title: 'Original title', body: 'Original content',
	createdAt, updatedAt: createdAt, lastEditedAt: null, author: null, upvoteCount: 2,
	category, comments: { totalCount: 2 }
};
const confirmed: DiscussionEdit = {
	title: 'Updated title', body: 'Updated content', bodyHTML: '<p>Updated content</p>',
	category: { ...category, id: 'questions', name: 'Questions', slug: 'questions' },
	updatedAt: editedAt, lastEditedAt: editedAt
};

let edits: typeof import('$lib/discussion-edits');
let cache: typeof import('$lib/cache');

function signIn(login: string | null): void {
	auth.viewer = login === null ? null : { login };
	cache.setCacheScope(login);
}

beforeEach(async () => {
	localStorage.clear();
	vi.resetModules();
	cache = await import('$lib/cache');
	edits = await import('$lib/discussion-edits');
	signIn('alice');
});

afterEach(() => vi.restoreAllMocks());

describe('confirmed discussion edits', () => {
	it('overlays the confirmed fields on the edited discussion and leaves unrelated data intact', () => {
		const comments = { totalCount: 3, nodes: ['existing comment'] };
		const snapshot = { ...original, updatedAt: undefined, comments };
		edits.rememberDiscussionEdit(original, confirmed);
		expect(edits.applyDiscussionEdit(snapshot)).toEqual({ ...snapshot, ...confirmed });
		expect(edits.applyDiscussionEdit(snapshot).comments).toBe(comments);
		expect(snapshot.title).toBe('Original title');
		const other = { ...original, number: 6, id: 'discussion-6' };
		expect(edits.applyDiscussionEdit(other)).toBe(other);
		const reusedNumber = { ...original, id: 'different-discussion' };
		expect(edits.applyDiscussionEdit(reusedNumber)).toBe(reusedNumber);
	});

	it('keeps a newer title edit and preserves a newer comment timestamp on an older edit', () => {
		edits.rememberDiscussionEdit(original, confirmed);
		const newerEdit = { ...original, title: 'A later title edit', lastEditedAt: later, updatedAt: later };
		expect(edits.applyDiscussionEdit(newerEdit)).toBe(newerEdit);
		const olderEditWithNewerComment = { ...original, lastEditedAt: createdAt, updatedAt: later };
		expect(edits.applyDiscussionEdit(olderEditWithNewerComment)).toEqual({
			...olderEditWithNewerComment, ...confirmed, updatedAt: later
		});
	});

	it('uses the update time when GitHub has no edit timestamp', () => {
		edits.rememberDiscussionEdit(original, { ...confirmed, lastEditedAt: null });
		expect(edits.applyDiscussionEdit(original).title).toBe(confirmed.title);
		const newer = { ...original, updatedAt: later };
		expect(edits.applyDiscussionEdit(newer)).toBe(newer);
	});

	it('uses the newer update when edit timestamps tie, including out-of-order confirmations', () => {
		edits.rememberDiscussionEdit(original, { ...confirmed, title: 'Newest confirmation', updatedAt: later });
		edits.rememberDiscussionEdit(original, confirmed);
		expect(edits.applyDiscussionEdit(original).title).toBe('Newest confirmation');
		const newerUpdate = { ...original, lastEditedAt: editedAt, updatedAt: '2026-11-01T15:00:00Z' };
		expect(edits.applyDiscussionEdit(newerUpdate)).toBe(newerUpdate);
	});

	it('retains content from the confirmed edit when a revision timestamp is missing', () => {
		const withoutTimestamps = { ...confirmed, updatedAt: undefined, lastEditedAt: null };
		const missing = { ...original, updatedAt: undefined };
		edits.rememberDiscussionEdit(original, withoutTimestamps);
		expect(edits.applyDiscussionEdit(missing)).toEqual({ ...missing, ...withoutTimestamps });

		edits.rememberDiscussionEdit(original, { ...confirmed, updatedAt: undefined });
		const tied = { ...missing, lastEditedAt: editedAt };
		expect(edits.applyDiscussionEdit(tied).title).toBe(confirmed.title);
	});

	it('recovers a confirmed edit on reload only for the account that made it', async () => {
		edits.rememberDiscussionEdit(original, confirmed);
		vi.resetModules();
		cache = await import('$lib/cache');
		edits = await import('$lib/discussion-edits');
		signIn('alice');
		expect(edits.applyDiscussionEdit(original).title).toBe(confirmed.title);
		signIn('bob');
		expect(edits.applyDiscussionEdit(original)).toBe(original);
		edits.rememberDiscussionEdit(original, { ...confirmed, title: 'Bob’s title' });
		expect(edits.applyDiscussionEdit(original).title).toBe('Bob’s title');
		signIn(null);
		edits.rememberDiscussionEdit(original, { ...confirmed, title: 'Guest title' });
		expect(edits.applyDiscussionEdit(original)).toBe(original);
		signIn('alice');
		expect(edits.applyDiscussionEdit(original).title).toBe(confirmed.title);
	});

	it('continues to apply confirmed edits in memory when browser storage is blocked', () => {
		vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
		vi.spyOn(Storage.prototype, 'key').mockImplementation(() => { throw new Error('blocked'); });
		vi.spyOn(Storage.prototype, 'length', 'get').mockImplementation(() => { throw new Error('blocked'); });
		expect(edits.applyDiscussionEdit(original)).toBe(original);
		edits.rememberDiscussionEdit(original, confirmed);
		expect(edits.applyDiscussionEdit(original).title).toBe(confirmed.title);
		signIn('bob');
		expect(edits.applyDiscussionEdit(original)).toBe(original);
	});
});
