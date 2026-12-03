import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Actor, Comment, Reply } from '$lib/github/types';

const { getParticipatedDiscussionNumbers } = vi.hoisted(() => ({ getParticipatedDiscussionNumbers: vi.fn() }));
vi.mock('$lib/github/api', () => ({ getParticipatedDiscussionNumbers }));

let participation: typeof import('$lib/participation.svelte')['participation'];

const actor = (login: string): Actor => ({ login, avatarUrl: '', url: '' });
const post = (number: number, login?: string) => ({ number, author: login ? actor(login) : null });
const detail = (number: number, nodes: Comment[], login?: string) => ({
	...post(number, login),
	comments: { nodes, totalCount: nodes.length, pageInfo: { endCursor: null, hasNextPage: false } }
});
const reply = (author: Actor | null): Reply => ({ id: 'reply', author, bodyHTML: '', createdAt: '', reactionGroups: [] });
const comment = (author: Actor | null, nodes: Reply[] = []): Comment => ({
	...reply(author), id: 'comment', isAnswer: false, replies: { nodes, totalCount: nodes.length }
});

beforeEach(async () => {
	vi.resetModules();
	getParticipatedDiscussionNumbers.mockReset().mockResolvedValue([]);
	({ participation } = await import('$lib/participation.svelte'));
});

describe('participation', () => {
	it('does not expose participation or request history when signed out', async () => {
		expect(participation.login).toBeNull();
		expect(participation.status).toBe('idle');
		await participation.setAccount(null);
		participation.remember(1, 'alice');
		participation.rememberDiscussion(detail(2, [comment(actor('alice'))], 'alice'));
		expect(participation.isParticipating(post(1, 'alice'))).toBe(false);
		expect(participation.isParticipating(post(2))).toBe(false);
		expect(getParticipatedDiscussionNumbers).not.toHaveBeenCalled();
	});

	it('marks own posts immediately and merges fetched history with local participation', async () => {
		const lookup = Promise.withResolvers<number[]>();
		getParticipatedDiscussionNumbers.mockReturnValueOnce(lookup.promise);
		const first = participation.setAccount('Alice');
		const repeated = participation.setAccount('ALICE');
		expect(participation.login).toBe('alice');
		expect(participation.status).toBe('loading');
		expect(participation.isParticipating(post(1, 'ALICE'))).toBe(true);
		expect(participation.isParticipating(post(2, 'someone'))).toBe(false);
		participation.remember(3, 'ALICE');
		participation.remember(4, 'other');
		participation.remember(5, null);
		lookup.resolve([2, 3]);
		await Promise.all([first, repeated]);
		expect(participation.status).toBe('ready');
		await participation.setAccount('alice');
		expect(getParticipatedDiscussionNumbers).toHaveBeenCalledExactlyOnceWith('alice');
		for (const number of [2, 3]) expect(participation.isParticipating(post(number))).toBe(true);
		for (const number of [4, 5]) expect(participation.isParticipating(post(number))).toBe(false);
	});

	it('learns participation from discussion bodies, top-level comments and nested replies', async () => {
		await participation.setAccount('alice');
		participation.rememberDiscussion(detail(1, [], 'Alice'));
		participation.rememberDiscussion(detail(2, [comment(actor('Alice'))]));
		participation.rememberDiscussion(detail(3, [comment(actor('bob'), [reply(null), reply(actor('ALICE'))])], 'bob'));
		participation.rememberDiscussion(detail(4, [comment(null, [reply(actor('bob'))])]));
		for (const number of [1, 2, 3]) expect(participation.isParticipating(post(number))).toBe(true);
		expect(participation.isParticipating(post(4))).toBe(false);
	});

	it('retains valid local history when the current lookup fails and retries it explicitly', async () => {
		getParticipatedDiscussionNumbers.mockRejectedValueOnce(new Error('off line')).mockResolvedValueOnce([2]);
		const initial = participation.setAccount('Alice');
		participation.remember(1);
		await initial;
		expect(participation.status).toBe('error');
		expect(participation.isParticipating(post(1))).toBe(true);
		await participation.setAccount('alice');
		expect(participation.status).toBe('ready');
		expect(participation.isParticipating(post(1))).toBe(true);
		expect(participation.isParticipating(post(2))).toBe(true);
	});

	it('clears old account history and ignores an obsolete success or failure', async () => {
		const alice = Promise.withResolvers<number[]>();
		const bob = Promise.withResolvers<number[]>();
		getParticipatedDiscussionNumbers.mockReturnValueOnce(alice.promise)
			.mockReturnValueOnce(bob.promise)
			.mockResolvedValueOnce([4]);
		const oldAlice = participation.setAccount('alice');
		participation.remember(1);
		const oldBob = participation.setAccount('bob');
		expect(participation.isParticipating(post(1))).toBe(false);
		await participation.setAccount('ann');
		bob.reject(new Error('stale request'));
		alice.resolve([2]);
		await Promise.all([oldAlice, oldBob]);
		expect(participation.login).toBe('ann');
		expect(participation.status).toBe('ready');
		expect(participation.isParticipating(post(2))).toBe(false);
		expect(participation.isParticipating(post(4))).toBe(true);
		await participation.setAccount(null);
		expect(participation.status).toBe('idle');
		expect(participation.isParticipating(post(4))).toBe(false);
	});
});
