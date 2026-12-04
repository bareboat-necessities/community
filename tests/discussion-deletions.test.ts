import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Comment, Discussion, Reply } from '$lib/github/types';

const { mockConfig } = vi.hoisted(() => ({ mockConfig: { repo: { owner: 'ExampleOrg', name: 'Forum' } } }));
vi.mock('$lib/config', () => ({ forumConfig: mockConfig }));

let deletions: typeof import('$lib/discussion-deletions');

function reply(id: string): Reply {
	return {
		id, bodyHTML: `<p>Original content for ${id}</p>`, createdAt: '2026-11-01T12:00:00Z',
		author: { login: 'Morgan', avatarUrl: '/avatar', url: '/user' }, viewerCanDelete: true,
		reactionGroups: [{ content: 'THUMBS_UP', reactors: { totalCount: 1 }, viewerHasReacted: true }]
	};
}

function comment(id: string, nodes: Reply[] = [], totalCount = nodes.length): Comment {
	return { ...reply(id), isAnswer: true, replies: { nodes, totalCount } };
}

function thread(nodes: Comment[], totalCount = nodes.length): Discussion {
	return {
		id: 'D_discussion', number: 5, title: 'Discussion', body: 'Content', bodyHTML: '<p>Content</p>',
		url: 'https://github.com/exampleorg/forum/discussions/5', createdAt: '2026-11-01T12:00:00Z',
		lastEditedAt: null, upvoteCount: 1, viewerHasUpvoted: true, locked: false, author: null,
		category: { id: 'category', name: 'General', slug: 'general', emojiHTML: '', description: null, isAnswerable: true },
		reactionGroups: [], comments: { nodes, totalCount, pageInfo: { endCursor: 'cursor', hasNextPage: true } }
	};
}

beforeEach(async () => {
	localStorage.clear();
	mockConfig.repo = { owner: 'ExampleOrg', name: 'Forum' };
	vi.resetModules();
	deletions = await import('$lib/discussion-deletions');
});

afterEach(() => vi.restoreAllMocks());

describe('deletion markers', () => {
	it('records scoped discussion and comment markers independently across navigation', async () => {
		deletions.rememberDeletedDiscussion(5);
		deletions.rememberDeletedComment('5');
		expect(deletions.isDeletedDiscussion(5)).toBe(true);
		expect(deletions.isDeletedComment('5')).toBe(true);
		expect(deletions.isDeletedDiscussion(6)).toBe(false);
		expect(deletions.isDeletedComment('6')).toBe(false);
		expect(localStorage.length).toBe(2);
		vi.resetModules();
		const nextVisit = await import('$lib/discussion-deletions');
		expect(nextVisit.isDeletedDiscussion(5)).toBe(true);
		expect(nextVisit.isDeletedComment('5')).toBe(true);
		mockConfig.repo.name = 'Another';
		expect(nextVisit.isDeletedDiscussion(5)).toBe(false);
		expect(nextVisit.isDeletedComment('5')).toBe(false);
	});

	it('uses separate keys so another tab can record independent items', () => {
		localStorage.setItem('dk:deleted:v1:exampleorg/forum:discussion:6', '1');
		localStorage.setItem('dk:deleted:v1:exampleorg/forum:comment:c', '1');
		deletions.rememberDeletedDiscussion(5);
		deletions.rememberDeletedComment('b');
		expect(deletions.isDeletedDiscussion(6)).toBe(true);
		expect(deletions.isDeletedComment('c')).toBe(true);
	});

	it('continues to hide deletions in memory when storage is unavailable', () => {
		vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
		deletions.rememberDeletedDiscussion(5);
		deletions.rememberDeletedComment('c');
		expect(deletions.isDeletedDiscussion(5)).toBe(true);
		expect(deletions.isDeletedDiscussion(6)).toBe(false);
		expect(deletions.isDeletedComment('c')).toBe(true);
		expect(deletions.isDeletedComment('d')).toBe(false);
	});
});

describe('applyDiscussionDeletions', () => {
	it('returns the same discussion when nothing is marked', () => {
		const discussion = thread([comment('childless'), comment('parent', [reply('reply')])]);
		expect(deletions.applyDiscussionDeletions(discussion)).toBe(discussion);
	});

	it('removes marked leaf and top-level rows and adjusts only the matching totals', () => {
		const first = comment('remove-top-level');
		const second = comment('parent', [reply('keep-reply'), reply('remove-reply')], 5);
		const third = comment('untouched');
		const discussion = thread([first, second, third], 13);
		const original = structuredClone(discussion);
		deletions.rememberDeletedComment('remove-top-level');
		deletions.rememberDeletedComment('remove-reply');
		const result = deletions.applyDiscussionDeletions(discussion);
		expect(result.comments).toEqual({
			nodes: [{ ...second, replies: { nodes: [second.replies.nodes[0]], totalCount: 4 } }, third],
			totalCount: 12, pageInfo: discussion.comments.pageInfo
		});
		expect(discussion).toEqual(original);
		expect(deletions.applyDiscussionDeletions(result)).toBe(result);
	});

	it('removes a marked parent when none of its replies survive', () => {
		const discussion = thread([comment('parent', [reply('first'), reply('second')])]);
		deletions.rememberDeletedComment('parent');
		deletions.rememberDeletedComment('first');
		deletions.rememberDeletedComment('second');
		const result = deletions.applyDiscussionDeletions(discussion);
		expect(result.comments.nodes).toEqual([]);
		expect(result.comments.totalCount).toBe(0);
		expect(deletions.applyDiscussionDeletions(result)).toBe(result);
	});

	it('scrubs a marked parent with live replies, preserving the thread and its total once', () => {
		const survivor = reply('keep-reply');
		const authorUrl = 'https://github.com/exampleorg/forum/discussions/5#discussioncomment-1';
		const original = { ...comment('parent', [survivor, reply('remove-reply')]), url: authorUrl, isMinimized: true };
		const discussion = thread([original]);
		deletions.rememberDeletedComment('parent');
		deletions.rememberDeletedComment('remove-reply');
		const result = deletions.applyDiscussionDeletions(discussion);
		expect(result.comments.nodes).toEqual([{
			id: original.id, createdAt: original.createdAt, author: null, bodyHTML: '<p>Comment deleted.</p>',
			reactionGroups: [], isAnswer: false, viewerCanDelete: false,
			replies: { nodes: [survivor], totalCount: 1 }
		}]);
		expect(result.comments.totalCount).toBe(1);
		expect(deletions.applyDiscussionDeletions(result)).toEqual(result);
		deletions.rememberDeletedComment(survivor.id);
		expect(deletions.applyDiscussionDeletions(result).comments.totalCount).toBe(0);
	});

	it('keeps the tombstone if the snapshot lists a partial or inconsistent set of replies', () => {
		deletions.rememberDeletedComment('parent');
		for (const partial of [comment('parent', [], 1), comment('parent', [reply('reply')], 0)]) {
			const result = deletions.applyDiscussionDeletions(thread([partial]));
			expect(result.comments.nodes[0].bodyHTML).toBe('<p>Comment deleted.</p>');
			expect(result.comments.nodes[0].replies).toEqual(partial.replies);
		}
	});

	it('scrubs GitHub-minimized parents and removes moderated replies without losing live replies or their cursor', () => {
		const keep = reply('visible');
		const pageInfo = { endCursor: 'next-replies', hasNextPage: true };
		const minimized = {
			...comment('minimized'),
			isMinimized: true,
			replies: { nodes: [keep, { ...reply('hidden'), isMinimized: true }, { ...reply('gone'), deletedAt: '2026-11-01T13:00:00Z' }], totalCount: 6, pageInfo }
		};
		const result = deletions.applyDiscussionDeletions(thread([minimized]));
		expect(result.comments.nodes).toEqual([{
			id: minimized.id, createdAt: minimized.createdAt, author: null, bodyHTML: '<p>GitHub minimized this comment.</p>',
			reactionGroups: [], isAnswer: false, isMinimized: true, viewerCanDelete: false,
			replies: { nodes: [keep], totalCount: 4, pageInfo }
		}]);
		expect(deletions.applyDiscussionDeletions(result)).toEqual(result);
	});

	it('keeps a remotely deleted parent only when its replies may still be available', () => {
		const deletedAt = '2026-11-01T13:00:00Z';
		const deleted = { ...comment('deleted'), deletedAt };
		const pending = {
			...comment('pending'), deletedAt, replies: { nodes: [], totalCount: 0, pageInfo: { endCursor: 'pending', hasNextPage: true } }
		};
		const result = deletions.applyDiscussionDeletions(thread([deleted, pending]));
		expect(result.comments.totalCount).toBe(1);
		expect(result.comments.nodes).toEqual([{
			id: pending.id, author: null, createdAt: pending.createdAt, bodyHTML: '<p>Comment deleted.</p>',
			reactionGroups: [], isAnswer: false, viewerCanDelete: false, deletedAt, replies: pending.replies
		}]);
	});
});
