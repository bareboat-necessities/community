import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Actor, Comment, Reply } from '$lib/github/types';

const { getDiscussionActivity } = vi.hoisted(() => ({ getDiscussionActivity: vi.fn() }));
vi.mock('$lib/github/api', () => ({ getDiscussionActivity }));

let participation: typeof import('$lib/participation.svelte')['participation'];

const actor = (login: string): Actor => ({ login, avatarUrl: '', url: '' });
const post = (number: number, login?: string) => ({ number, author: login ? actor(login) : null });

const mention = '<a class="user-mention notranslate" data-hovercard-type="user" href="https://github.com/ALICE">@Alice</a>';
const activity = (participated: number[] = [], mentioned: number[] = []) => ({ participated, mentioned });
const detail = (number: number, nodes: Comment[], login?: string, bodyHTML = '') => ({
	...post(number, login),
	bodyHTML,
	comments: { nodes, totalCount: nodes.length, pageInfo: { endCursor: null, hasNextPage: false } }
});
const reply = (author: Actor | null, bodyHTML = '', isMinimized = false): Reply =>
	({ id: 'reply', author, bodyHTML, isMinimized, createdAt: '', reactionGroups: [] });
const comment = (author: Actor | null, nodes: Reply[] = [], bodyHTML = '', isMinimized = false): Comment => ({
	...reply(author, bodyHTML, isMinimized), id: 'comment', isAnswer: false, replies: { nodes, totalCount: nodes.length }
});

beforeEach(async () => {
	vi.resetModules();
	getDiscussionActivity.mockReset().mockResolvedValue(activity());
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
		expect(participation.isMentioned(post(2))).toBe(false);
		expect(getDiscussionActivity).not.toHaveBeenCalled();
	});

	it('marks own posts immediately and merges fetched history with local participation', async () => {
		const lookup = Promise.withResolvers<ReturnType<typeof activity>>();
		getDiscussionActivity.mockReturnValueOnce(lookup.promise);
		const first = participation.setAccount('Alice');
		const repeated = participation.setAccount('ALICE');
		expect(participation.login).toBe('alice');
		expect(participation.status).toBe('loading');
		expect(participation.isParticipating(post(1, 'ALICE'))).toBe(true);
		expect(participation.isParticipating(post(2, 'someone'))).toBe(false);
		participation.remember(3, 'ALICE');
		participation.remember(4, 'other');
		participation.remember(5, null);
		lookup.resolve(activity([2, 3], [2]));
		await Promise.all([first, repeated]);
		expect(participation.status).toBe('ready');
		await participation.setAccount('alice');
		expect(getDiscussionActivity).toHaveBeenCalledExactlyOnceWith('alice');
		for (const number of [2, 3]) expect(participation.isParticipating(post(number))).toBe(true);
		for (const number of [4, 5]) expect(participation.isParticipating(post(number))).toBe(false);
		expect(participation.isMentioned(post(2))).toBe(true);
		expect(participation.isMentioned(post(3))).toBe(false);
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

	it('discovers root, comment and nested reply mentions without counting self-mentions or minimized content', async () => {
		await participation.setAccount('alice');
		participation.rememberDiscussion(detail(10, [], 'bob', mention));
		participation.rememberDiscussion(detail(10, []));
		participation.rememberDiscussion(detail(11, [comment(actor('bob'), [], mention)]));
		participation.rememberDiscussion(detail(12, [comment(actor('bob'), [reply(null, mention)])]));
		participation.rememberDiscussion(detail(13, [comment(actor('alice'), [reply(actor('ALICE'), mention)], mention)], 'ALICE', mention));
		participation.rememberDiscussion(detail(14, [comment(actor('bob'), [reply(actor('bob'), mention, true)], mention, true)]));
		for (const number of [10, 11, 12]) expect(participation.isMentioned(post(number))).toBe(true);
		for (const number of [13, 14]) expect(participation.isMentioned(post(number))).toBe(false);
	});

	it('retains valid local history when the current lookup fails and retries it explicitly', async () => {
		getDiscussionActivity.mockRejectedValueOnce(new Error('off line')).mockResolvedValueOnce(activity([2]));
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
		const alice = Promise.withResolvers<ReturnType<typeof activity>>();
		const bob = Promise.withResolvers<ReturnType<typeof activity>>();
		getDiscussionActivity.mockReturnValueOnce(alice.promise)
			.mockReturnValueOnce(bob.promise)
			.mockResolvedValueOnce(activity([4], [4]));
		const oldAlice = participation.setAccount('alice');
		participation.remember(1);
		const oldBob = participation.setAccount('bob');
		expect(participation.isParticipating(post(1))).toBe(false);
		await participation.setAccount('ann');
		bob.reject(new Error('stale request'));
		alice.resolve(activity([2], [2]));
		await Promise.all([oldAlice, oldBob]);
		expect(participation.login).toBe('ann');
		expect(participation.status).toBe('ready');
		expect(participation.isParticipating(post(2))).toBe(false);
		expect(participation.isParticipating(post(4))).toBe(true);
		expect(participation.isMentioned(post(2))).toBe(false);
		expect(participation.isMentioned(post(4))).toBe(true);
		await participation.setAccount(null);
		expect(participation.status).toBe('idle');
		expect(participation.isParticipating(post(4))).toBe(false);
		expect(participation.isMentioned(post(4))).toBe(false);
	});
});
