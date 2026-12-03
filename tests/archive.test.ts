import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

const { mockConfig } = vi.hoisted(() => ({
	mockConfig: {
		repo: { owner: 'o', name: 'r' },
		archive: { enabled: true, dataBranch: 'data' },
		content: { topics: { include: [] as string[], exclude: [] as string[] } }
	}
}));
vi.mock('$lib/config', () => ({ forumConfig: mockConfig }));

let client: typeof import('$lib/archive/client');
let fetchMock: Mock;

const ok = (data: unknown) => ({ ok: true, json: async () => data });

beforeEach(async () => {
	vi.resetModules();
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

	it('fetches the post index', async () => {
		const index = { archivedAt: 'T', discussions: [{ id: 'd1' }] };
		fetchMock.mockResolvedValue(ok(index));
		expect(await client.fetchArchiveIndex()).toEqual(index);
		expect(fetchMock.mock.calls[0][0]).toContain('/data/posts/index.json');
	});

	it('fetches an archived discussion by number', async () => {
		fetchMock.mockResolvedValue(ok({ number: 42 }));
		expect(await client.fetchArchivedDiscussion(42)).toEqual({ number: 42 });
		expect(fetchMock.mock.calls[0][0]).toContain('/data/posts/42/content.json');
	});

	it('fetches a profile rep file with the login lowercased', async () => {
		const rep = { rep: 12, updatedAt: 'T', breakdown: { post: 1, comment: 2, answerAccepted: 0 } };
		fetchMock.mockResolvedValue(ok(rep));
		expect(await client.fetchProfileRep('Alice')).toEqual(rep);
		expect(fetchMock.mock.calls[0][0]).toContain('/data/profiles/alice/rep.json');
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

	it('ranks exact and partial title matches before body matches, then sorts by recency', async () => {
		const discussions = [
			discussion(99, 'BBN install notes', '**Marine** [radar](https://example.com)'),
			discussion(11, 'Marine radar'),
			discussion(20, 'Installing marine radar'),
			discussion(21, 'Choosing marine radar'),
			discussion(50, 'Radar setup', 'How to use marine features'),
			discussion(100, 'Marine weather')
		];
		fetchMock.mockResolvedValue(ok({ discussions }));
		const result = await client.searchArchivedDiscussions('  Ｍarine    RADAR  ');
		expect(result.discussionCount).toBe(5);
		expect(result.nodes.map(({ number }) => number)).toEqual([11, 21, 20, 50, 99]);
	});

	it('honors included and excluded topics', async () => {
		mockConfig.content.topics = { include: ['general', 'ideas'], exclude: ['ideas'] };
		fetchMock.mockResolvedValue(ok({ discussions: [
			discussion(1, 'Radar'),
			discussion(2, 'Radar', undefined, 'show-and-tell'),
			discussion(3, 'Radar', undefined, 'ideas')
		] }));
		const result = await client.searchArchivedDiscussions('radar');
		expect(result.nodes.map(({ number }) => number)).toEqual([1]);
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
