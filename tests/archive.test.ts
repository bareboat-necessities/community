import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

const { mockConfig } = vi.hoisted(() => ({
	mockConfig: {
		repo: { owner: 'o', name: 'r' },
		archive: { enabled: true, dataBranch: 'data' },
		rep: { dataBranch: 'reputation-data' },
		content: { topics: { include: [] as string[], exclude: [] as string[] } }
	}
}));
vi.mock('$lib/config', () => ({ forumConfig: mockConfig }));

let client: typeof import('$lib/archive/client');
let fetchMock: Mock;

const ok = (data: unknown) => ({ ok: true, json: async () => data });

beforeEach(async () => {
	vi.resetModules();
	localStorage.clear();
	fetchMock = vi.fn();
	vi.stubGlobal('fetch', fetchMock);
	mockConfig.content.topics = { include: [], exclude: [] };
	client = await import('$lib/archive/client');
});

describe('archive client', () => {
	it('fetches meta.json from the data branch', async () => {
		const meta = { archivedAt: 'T', categories: [], pinned: [] };
		fetchMock.mockResolvedValue(ok(meta));
		expect(await client.fetchArchiveMeta()).toEqual(meta);
		expect(fetchMock).toHaveBeenCalledWith(
			'https://raw.githubusercontent.com/o/r/data/meta.json',
			{ cache: 'no-cache' }
		);
	});

	it('uses the latest archive navigation, including explicitly empty sections', async () => {
		const nav = { sections: [], categorySlugs: ['general'] };
		const meta = { archivedAt: 'T', categories: [], pinned: [], navigation: nav, sections: [{ name: 'Old', categorySlugs: ['general'] }] };
		expect(await client.fetchDiscussionNavigation(meta)).toEqual(nav);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('continues to support archive snapshots that only publish section groups', async () => {
		const sections = [{ name: 'Help', categorySlugs: ['general'] }];
		expect(await client.fetchDiscussionNavigation({ archivedAt: 'T', categories: [], pinned: [], sections })).toEqual({ sections, categorySlugs: [] });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('falls back to the site build snapshot if archive navigation is absent', async () => {
		const nav = { sections: [], categorySlugs: ['general', 'q-a'] };
		fetchMock.mockResolvedValueOnce(ok(nav));
		expect(await client.fetchDiscussionNavigation({ archivedAt: 'T', categories: [], pinned: [] })).toEqual(nav);
		expect(fetchMock).toHaveBeenCalledWith('/discussion-navigation.json', { cache: 'no-cache' });
	});

	it('leaves topics flat if the public navigation endpoint is missing or offline', async () => {
		fetchMock.mockResolvedValueOnce({ ok: false, status: 404 }).mockRejectedValueOnce(new TypeError('offline'));
		expect(await client.fetchDiscussionNavigation(null)).toBeNull();
		expect(await client.fetchDiscussionNavigation(null)).toBeNull();
	});

	it('fetches the post index', async () => {
		const index = { archivedAt: 'T', discussions: [{ id: 'd1' }] };
		fetchMock.mockResolvedValue(ok(index));
		expect(await client.fetchArchiveIndex()).toEqual(index);
		expect(fetchMock.mock.calls[0][0]).toContain('/data/posts/index.json');
	});

	it('shares concurrent post-index fetches and retries a failed request', async () => {
		fetchMock.mockResolvedValueOnce({ ok: false, status: 503 });
		const first = client.fetchArchiveIndex();
		expect(client.fetchArchiveIndex()).toBe(first);
		expect(await first).toBeNull();
		expect(fetchMock).toHaveBeenCalledTimes(1);

		const index = { archivedAt: 'T', discussions: [] };
		fetchMock.mockResolvedValueOnce(ok(index));
		expect(await client.fetchArchiveIndex()).toEqual(index);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('fetches an archived discussion by number', async () => {
		fetchMock.mockResolvedValue(ok({ number: 42 }));
		expect(await client.fetchArchivedDiscussion(42)).toEqual({ number: 42 });
		expect(fetchMock.mock.calls[0][0]).toContain('/data/posts/42/content.json');
	});

	it('fetches reputation from its own branch with the login lowercased', async () => {
		const rep = { rep: 12, updatedAt: 'T', breakdown: { post: 1, comment: 2, answerAccepted: 0 } };
		fetchMock.mockResolvedValue(ok(rep));
		expect(await client.fetchProfileRep('Alice')).toEqual(rep);
		expect(fetchMock).toHaveBeenCalledWith(
			'https://raw.githubusercontent.com/o/r/reputation-data/profiles/alice/rep.json',
			{ cache: 'no-cache' }
		);
	});

	it('returns null on HTTP errors (not yet archived)', async () => {
		fetchMock.mockResolvedValue({ ok: false, status: 404 });
		expect(await client.fetchArchiveMeta()).toBeNull();
	});

	it('returns null on network failure', async () => {
		fetchMock.mockRejectedValue(new TypeError('offline'));
		expect(await client.fetchArchivedDiscussion(1)).toBeNull();
	});
});

describe('archive search', () => {
	const discussion = (number: number, title: string, body?: string, slug = 'general') => ({
		number, title, body, category: { slug }
	});

	function setIndex(discussions: ReturnType<typeof discussion>[], comments = {}) {
		fetchMock.mockImplementation(async (url: string) =>
			ok(url.endsWith('/comment-index.json') ? { comments } : { discussions })
		);
	}

	it('ranks exact and partial title matches before body matches, then sorts by recency', async () => {
		const discussions = [
			discussion(99, 'Project install notes', '**Marine** [radar](https://example.com)'),
			discussion(11, 'Marine radar'),
			discussion(20, 'Installing marine radar'),
			discussion(21, 'Choosing marine radar'),
			discussion(50, 'Radar setup', 'How to use marine features'),
			discussion(100, 'Marine weather')
		];
		setIndex(discussions);
		const result = await client.searchArchivedDiscussions('  Ｍarine    RADAR  ');
		expect(result.discussionCount).toBe(5);
		expect(result.nodes.map(({ number }) => number)).toEqual([11, 21, 20, 50, 99]);
	});

	it('honors included and excluded topics', async () => {
		mockConfig.content.topics = { include: ['general', 'ideas'], exclude: ['ideas'] };
		setIndex([
			discussion(1, 'Radar'),
			discussion(2, 'Radar', undefined, 'show-and-tell'),
			discussion(3, 'Radar', undefined, 'ideas')
		], { 2: [{ id: 'hidden', text: 'Radar' }] });
		const result = await client.searchArchivedDiscussions('radar');
		expect(result.nodes.map(({ number }) => number)).toEqual([1]);
	});

	it('matches punctuation, accents, and compact technical names in the loaded index', async () => {
		const discussions = [
			discussion(1, 'NMEA 2000'),
			discussion(2, 'SignalK'),
			discussion(3, 'Installing Signal K'),
			discussion(4, 'Café on the water')
		];
		setIndex(discussions);
		expect((await client.searchArchivedDiscussions('NMEA‑2000')).nodes.map(({ number }) => number))
			.toEqual([1]);
		expect((await client.searchArchivedDiscussions('Signal-K')).nodes.map(({ number }) => number))
			.toEqual([2, 3]);
		expect((await client.searchArchivedDiscussions('signalk')).nodes.map(({ number }) => number))
			.toEqual([2, 3]);
		expect((await client.searchArchivedDiscussions('cafe')).nodes.map(({ number }) => number))
			.toEqual([4]);
	});

	it('matches commands in opening posts and can search a loaded feed without another request', async () => {
		setIndex([discussion(1, 'Install notes', '```sh\napt-get update\n```')]);
		const index = await client.fetchArchiveIndex();
		const result = await client.searchArchivedDiscussions('apt-get', index?.discussions);
		expect(result.nodes.map(({ number }) => number)).toEqual([1]);
		expect(fetchMock.mock.calls.filter(([url]) => url.endsWith('/posts/index.json'))).toHaveLength(1);
	});

	it('finds comment matches and links to the first matching comment after opening-post results', async () => {
		setIndex([
			discussion(3, 'AtomS3R compass'),
			discussion(390, 'Mac Arthur HAT compatibility'),
			discussion(447, 'IMU support', 'Compass and sensors'),
			discussion(449, 'Other IMU')
		], {
			390: [{ id: 'unrelated', text: 'Raspberry Pi' }, { id: 'reply-390', text: 'AtomS3R compass' }],
			447: [{ id: 'comment-447', text: 'AtomS3R' }],
			449: [{ id: 'unrelated-449', text: 'AtomS3' }]
		});

		const result = await client.searchArchivedDiscussions('Atoms3r compass');
		expect(result.nodes.map(({ number }) => number)).toEqual([3, 447, 390]);
		expect(result.commentIds).toEqual({ 390: 'reply-390', 447: 'comment-447' });
		expect(result.commentsUnavailable).toBe(false);

		await client.searchArchivedDiscussions('compass');
		expect(fetchMock.mock.calls.filter(([url]) => url.endsWith('/comment-index.json'))).toHaveLength(1);
	});

	it('excludes deleted threads and comments even when the search index is already cached', async () => {
		setIndex([
			discussion(1, 'Deleted discussion', 'Radar setup'),
			discussion(2, 'Installation tips'),
			discussion(3, 'Hardware questions'),
			discussion(4, 'Radar FAQ')
		], {
			1: [{ id: 'reply-in-deleted-thread', text: 'Radar' }],
			2: [{ id: 'deleted-reply', text: 'Radar' }, { id: 'remaining-reply', text: 'Radar tips' }],
			3: [{ id: 'deleted-comment', text: 'Radar' }]
		});
		const before = await client.searchArchivedDiscussions('radar');
		expect(before.discussionCount).toBe(4);
		expect(before.commentIds).toEqual({ 2: 'deleted-reply', 3: 'deleted-comment' });
		const { rememberDeletedDiscussion, rememberDeletedComment } = await import('$lib/discussion-deletions');
		rememberDeletedDiscussion(1);
		rememberDeletedComment('deleted-reply');
		rememberDeletedComment('deleted-comment');
		const after = await client.searchArchivedDiscussions('radar');
		expect(after.discussionCount).toBe(2);
		expect(after.nodes.map(({ number }) => number)).toEqual([4, 2]);
		expect(after.commentIds).toEqual({ 2: 'remaining-reply' });
		expect(fetchMock.mock.calls.filter(([url]) => url.endsWith('/comment-index.json'))).toHaveLength(1);
	});

	it('keeps opening-post matches and retries when the comments index is temporarily unavailable', async () => {
		fetchMock.mockImplementation(async (url: string) =>
			url.endsWith('/comment-index.json') ? { ok: false, status: 503 } : ok({
				discussions: [discussion(1, 'AtomS3R'), discussion(447, 'IMU support')]
			})
		);
		const initial = await client.searchArchivedDiscussions('atoms3r');
		expect(initial.nodes.map(({ number }) => number)).toEqual([1]);
		expect(initial.commentsUnavailable).toBe(true);

		setIndex([discussion(447, 'IMU support')], { 447: [{ id: 'comment-447', text: 'AtomS3R' }] });
		const retried = await client.searchArchivedDiscussions('atoms3r');
		expect(retried.commentIds).toEqual({ 447: 'comment-447' });
		expect(retried.commentsUnavailable).toBe(false);
	});

	it('does not fetch when given a blank query', async () => {
		expect(await client.searchArchivedDiscussions('  ')).toEqual({ discussionCount: 0, nodes: [] });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('reports when the archive is unavailable', async () => {
		fetchMock.mockResolvedValue({ ok: false, status: 404 });
		await expect(client.searchArchivedDiscussions('radar')).rejects.toThrow('could not be loaded');
	});
});
