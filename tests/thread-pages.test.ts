import { describe, expect, it } from 'vitest';
import { appendThreadPage } from '$lib/github/thread-pages';
import type { Reply } from '$lib/github/types';

const message = (id: string, time: string): Reply => ({ id, createdAt: time, author: null, bodyHTML: '', reactionGroups: [] });

describe('appendThreadPage', () => {
	it('merges chronological rows without overwriting or duplicating already displayed messages', () => {
		const first = message('first', '2026-12-01T01:00:00Z');
		const middle = message('middle', '2026-12-01T02:00:00Z');
		const local = message('recent', '2026-12-01T03:00:00Z');
		const cursor = { endCursor: 'next', hasNextPage: true };
		const previous = { nodes: [first, local], totalCount: 25 };
		const next = { nodes: [{ ...first, bodyHTML: 'overlap' }, middle, middle], totalCount: 27, pageInfo: cursor };
		expect(appendThreadPage(previous, next)).toEqual({ nodes: [first, middle, local], totalCount: 25, pageInfo: cursor });
		expect(previous.nodes).toEqual([first, local]);
	});

	it('counts loaded messages even if they exceed a stale thread total', () => {
		const node = message('new', '2026-12-01T01:00:00Z');
		const pageInfo = { endCursor: null, hasNextPage: false };
		expect(appendThreadPage({ nodes: [], totalCount: 0 }, { nodes: [node], totalCount: 1, pageInfo })).toEqual({ nodes: [node], totalCount: 1, pageInfo });
	});
});
