import { describe, expect, it } from 'vitest';
import { discussionParticipants } from '$lib/github/mention-people';
import type { Actor, Reply } from '$lib/github/types';

const actor = (login: string): Actor => ({ login, avatarUrl: '', url: '' });
const post = (id: string, author: Actor | null, rest: Partial<Reply> = {}): Reply => ({
	id, author, createdAt: '2026-12-03T20:00:00Z', bodyHTML: '', reactionGroups: [], ...rest
});
const pageInfo = { endCursor: null, hasNextPage: false };

describe('discussionParticipants', () => {
	it('prefers the author and visible commenters, then adds participants from later pages', () => {
		const author = actor('Captain');
		const commenter = actor('Katy');
		const replier = actor('FirstMate');
		const late = actor('Navigator');
		const nodes = [
			{
				...post('c1', commenter), isAnswer: false,
				replies: { totalCount: 3, nodes: [post('r1', replier), post('r2', actor('CAPTAIN')), post('r3', null)] }
			},
			{
				...post('c2', actor('hidden-parent'), { isMinimized: true }), isAnswer: false,
				replies: { totalCount: 2, nodes: [post('r4', actor('deleted'), { deletedAt: '2026-12-03T20:02:00Z' }), post('r5', actor('muted'), { isMinimized: true })] }
			},
			{
				...post('c3', actor('removed-parent'), { deletedAt: '2026-12-03T20:02:00Z' }), isAnswer: false,
				replies: { totalCount: 1, nodes: [post('r6', actor('KATY'))] }
			}
		];
		const discussion = { author, comments: { totalCount: nodes.length, pageInfo, nodes } };
		expect(discussionParticipants(discussion, [late, actor('firstmate')])).toEqual([author, commenter, replier, late]);
	});

	it('returns no people when the author is unavailable and nobody has replied', () => {
		expect(discussionParticipants({ author: null, comments: { totalCount: 0, pageInfo, nodes: [] } })).toEqual([]);
	});
});
