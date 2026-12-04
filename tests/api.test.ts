import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { Discussion } from '$lib/github/types';

const { mockConfig, mockAuth, invalidateCache } = vi.hoisted(() => {
	const invalidateCache = vi.fn();
	const mockAuth = { token: 'tok' as string | null, signOut: vi.fn() };
	const mockConfig = {
		repo: { owner: 'o', name: 'r' },
		content: {
			pageSize: 25,
			sort: 'CREATED_AT',
			listExcerpts: true,
			articles: { enabled: true, marker: '<!-- dk:article -->' },
			topics: { include: [] as string[], exclude: [] as string[], restricted: [] as string[] }
		}
	};
	return { mockConfig, mockAuth, invalidateCache };
});

vi.mock('$lib/config', () => ({ forumConfig: mockConfig }));
vi.mock('$lib/github/auth.svelte', () => ({ auth: mockAuth }));
vi.mock('$lib/cache', () => ({ invalidateCache }));

let api: typeof import('$lib/github/api');
let fetchMock: Mock;

const gqlOk = (data: unknown) => ({
	ok: true,
	status: 200,
	json: async () => ({ data })
});

const feed = {
	totalCount: 1,
	pageInfo: { endCursor: 'X', hasNextPage: false },
	nodes: [{ id: 'd1' }]
};

// the combined bootstrap query: categories + permission + home feed + pins
const categoriesData = (
	nodes: unknown[],
	viewerPermission: string | null = 'READ',
	pinned: unknown[] = []
) => ({
	repository: {
		id: 'RID',
		viewerPermission,
		discussionCategories: { nodes },
		discussions: feed,
		pinnedDiscussions: { nodes: pinned.map((discussion) => ({ discussion })) }
	}
});

const cat = (slug: string) => ({
	id: `id-${slug}`,
	name: slug,
	slug,
	emojiHTML: '<div>🎉</div>',
	description: null,
	isAnswerable: false
});

beforeEach(async () => {
	vi.resetModules();
	mockAuth.token = 'tok';
	mockAuth.signOut.mockClear();
	mockConfig.content.topics.include = [];
	mockConfig.content.topics.exclude = [];
	mockConfig.content.articles.enabled = true;
	mockConfig.content.listExcerpts = true;
	invalidateCache.mockClear();
	fetchMock = vi.fn();
	vi.stubGlobal('fetch', fetchMock);
	api = await import('$lib/github/api');
});

describe('article helpers', () => {
	it('detects the marker at the start of a body', () => {
		expect(api.isArticle('<!-- dk:article -->\n\nhi')).toBe(true);
		expect(api.isArticle('hi <!-- dk:article -->')).toBe(false);
	});

	it('never reports articles when the feature is disabled', () => {
		mockConfig.content.articles.enabled = false;
		expect(api.isArticle('<!-- dk:article -->\n\nhi')).toBe(false);
	});

	it('strips the marker only when present', () => {
		expect(api.stripMarker('<!-- dk:article -->\n\nbody')).toBe('body');
		expect(api.stripMarker('plain body')).toBe('plain body');
	});
});

describe('gql error handling (via getCategories)', () => {
	it('rejects when signed out', async () => {
		mockAuth.token = null;
		await expect(api.getCategories()).rejects.toThrow(/Sign in/);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('signs out and rejects on a 401', async () => {
		fetchMock.mockResolvedValue({ ok: false, status: 401 });
		await expect(api.getCategories()).rejects.toThrow(/no longer valid/);
		expect(mockAuth.signOut).toHaveBeenCalled();
	});

	it('does not sign out or clear the newer overview when an old token gets a late 401', async () => {
		let respond!: (response: { ok: boolean; status: number }) => void;
		fetchMock.mockReturnValueOnce(new Promise((resolve) => { respond = resolve; }));
		const obsolete = api.getOverview();
		const expired = expect(obsolete).rejects.toThrow(/no longer valid/);
		mockAuth.token = 'new-account';
		fetchMock.mockResolvedValue(gqlOk(categoriesData([cat('a')], 'READ')));
		const current = api.getOverview();

		respond({ ok: false, status: 401 });
		await expired;
		await expect(current).resolves.toMatchObject({ viewerPermission: 'READ' });
		expect(mockAuth.signOut).not.toHaveBeenCalled();
		expect(api.getOverview()).toBe(current);
	});

	it('ignores a successful response from a previous token', async () => {
		fetchMock.mockResolvedValue({
			ok: true,
			status: 200,
			json: async () => {
				mockAuth.token = 'new-account';
				return { data: categoriesData([cat('a')], 'WRITE') };
			}
		});
		await expect(api.getOverview()).rejects.toThrow(/sign-in changed/);
	});

	it('rejects on other HTTP errors', async () => {
		fetchMock.mockResolvedValue({ ok: false, status: 502 });
		await expect(api.getCategories()).rejects.toThrow(/502/);
	});

	it('rejects with the first GraphQL error message', async () => {
		fetchMock.mockResolvedValue({
			ok: true,
			status: 200,
			json: async () => ({ errors: [{ message: 'Boom' }] })
		});
		await expect(api.getCategories()).rejects.toThrow('Boom');
	});
});

describe('getCategories', () => {
	it('fetches, filters via include/exclude, and caches', async () => {
		mockConfig.content.topics.include = ['a', 'b'];
		mockConfig.content.topics.exclude = ['b'];
		fetchMock.mockResolvedValue(
			gqlOk(categoriesData([cat('a'), cat('b'), cat('c')], 'WRITE'))
		);
		const first = await api.getCategories();
		expect(first.map((c) => c.slug)).toEqual(['a']);
		const second = await api.getCategories();
		expect(second).toBe(first);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
});

describe('getViewerPermission', () => {
	it('loads categories on demand and reports the permission', async () => {
		fetchMock.mockResolvedValue(gqlOk(categoriesData([cat('a')], 'WRITE')));
		expect(await api.getViewerPermission()).toBe('WRITE');
	});

	it('defaults to READ for anonymous-permission repos', async () => {
		fetchMock.mockResolvedValue(gqlOk(categoriesData([cat('a')], null)));
		expect(await api.getViewerPermission()).toBe('READ');
	});

	it('serves repeat calls from the cache', async () => {
		fetchMock.mockResolvedValue(gqlOk(categoriesData([cat('a')], 'ADMIN')));
		await api.getViewerPermission();
		expect(await api.getViewerPermission()).toBe('ADMIN');
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
});

describe('getOverview', () => {
	it('fetches everything in one round-trip and includes the home feed', async () => {
		fetchMock.mockResolvedValue(gqlOk(categoriesData([cat('a')], 'WRITE')));
		const overview = await api.getOverview();
		expect(overview.discussions).toEqual(feed);
		expect(overview.viewerPermission).toBe('WRITE');
		expect(overview.pinned).toEqual([]);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const body = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(body.query).toContain('discussionCategories');
		expect(body.query).toContain('discussions(first: $first');
		expect(body.query).toContain('pinnedDiscussions');
	});

	it('returns pins but hides those in excluded topics', async () => {
		mockConfig.content.topics.exclude = ['hidden'];
		const pin = (slug: string, id: string) => ({ id, category: { slug } });
		fetchMock.mockResolvedValue(
			gqlOk(categoriesData([cat('a')], 'READ', [pin('a', 'p1'), pin('hidden', 'p2')]))
		);
		const overview = await api.getOverview();
		expect(overview.pinned.map((p) => p.id)).toEqual(['p1']);
	});

	it('deduplicates concurrent callers but honours fresh', async () => {
		fetchMock.mockResolvedValue(gqlOk(categoriesData([cat('a')])));
		await Promise.all([api.getOverview(), api.getOverview()]);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		await api.getOverview({ fresh: true });
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('does not cache failures', async () => {
		fetchMock.mockResolvedValueOnce({ ok: false, status: 500 });
		await expect(api.getOverview()).rejects.toThrow(/500/);
		fetchMock.mockResolvedValue(gqlOk(categoriesData([cat('a')])));
		await expect(api.getOverview()).resolves.toBeTruthy();
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});
});

describe('list body field trimming', () => {
	const load = async () => {
		vi.resetModules();
		return await import('$lib/github/api');
	};

	it('keeps body when only articles are enabled', async () => {
		mockConfig.content.listExcerpts = false;
		mockConfig.content.articles.enabled = true;
		const trimmed = await load();
		fetchMock.mockResolvedValue(gqlOk({ repository: { discussions: feed } }));
		await trimmed.listDiscussions({});
		expect(JSON.parse(fetchMock.mock.calls[0][1].body).query).toMatch(/\bbody\b/);
	});

	it('omits body when excerpts and articles are both disabled', async () => {
		mockConfig.content.listExcerpts = false;
		mockConfig.content.articles.enabled = false;
		const trimmed = await load();
		fetchMock.mockResolvedValue(gqlOk({ repository: { discussions: feed } }));
		await trimmed.listDiscussions({});
		expect(JSON.parse(fetchMock.mock.calls[0][1].body).query).not.toMatch(/\bbody\b/);
	});
});

describe('listDiscussions', () => {
	const page = {
		totalCount: 1,
		pageInfo: { endCursor: 'X', hasNextPage: false },
		nodes: [{ id: 'd1' }]
	};

	it('uses the configured page size by default', async () => {
		fetchMock.mockResolvedValue(gqlOk({ repository: { discussions: page } }));
		const out = await api.listDiscussions({});
		expect(out).toEqual(page);
		const body = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(body.variables).toMatchObject({ owner: 'o', repo: 'r', first: 25, after: null, categoryId: null });
		expect(body.query).toContain('CREATED_AT');
	});

	it('passes explicit paging and category options', async () => {
		fetchMock.mockResolvedValue(gqlOk({ repository: { discussions: page } }));
		await api.listDiscussions({ first: 5, after: 'CUR', categoryId: 'CID' });
		const body = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(body.variables).toMatchObject({ first: 5, after: 'CUR', categoryId: 'CID' });
	});
});

describe('getDiscussion', () => {
	it('returns the discussion with GitHub delete permissions for comments and replies', async () => {
		const discussion = {
			id: 'D', number: 7, viewerCanDelete: true,
			comments: { nodes: [{ viewerCanDelete: true, replies: { nodes: [{ viewerCanDelete: false }] } }] }
		};
		fetchMock.mockResolvedValue(gqlOk({ repository: { discussion } }));
		expect(await api.getDiscussion(7)).toEqual(discussion);
		const { query } = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(query).toMatch(/comments\(first: 25\)[\s\S]*nodes \{\s*id bodyHTML createdAt lastEditedAt isAnswer isMinimized viewerCanDelete deletedAt/);
		expect(query).toMatch(/replies\(first: 10\)[\s\S]*pageInfo \{ endCursor hasNextPage \}[\s\S]*nodes \{\s*id bodyHTML createdAt lastEditedAt isAnswer isMinimized viewerCanDelete deletedAt/);
	});

	it('throws when it does not exist', async () => {
		fetchMock.mockResolvedValue(gqlOk({ repository: { discussion: null } }));
		await expect(api.getDiscussion(999)).rejects.toThrow(/not found/i);
	});
});

describe('discussion message paging', () => {
	const page = {
		totalCount: 54,
		nodes: [{ id: 'returned' }],
		pageInfo: { hasNextPage: true, endCursor: 'next' }
	};

	it('fetches only the requested discussion comment page with its reply previews', async () => {
		fetchMock.mockResolvedValue(gqlOk({ node: { comments: page } }));
		await expect(api.listDiscussionComments('D', 'current')).resolves.toEqual(page);
		const { query, variables } = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(variables).toEqual({ id: 'D', after: 'current' });
		expect(query).toContain('... on Discussion {');
		expect(query).toContain('comments(first: 25, after: $after)');
		expect(query).toContain('replies(first: 10)');
	});

	it('fetches only the requested reply page and accepts a terminal null cursor', async () => {
		const final = { ...page, pageInfo: { hasNextPage: false, endCursor: null } };
		fetchMock.mockResolvedValue(gqlOk({ node: { replies: final } }));
		await expect(api.listDiscussionReplies('C', 'current')).resolves.toEqual(final);
		const { query, variables } = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(variables).toEqual({ id: 'C', after: 'current' });
		expect(query).toContain('... on DiscussionComment {');
		expect(query).toContain('replies(first: 25, after: $after)');
	});

	it('reports a removed discussion or a reply target of the wrong type', async () => {
		fetchMock.mockResolvedValueOnce(gqlOk({ node: null })).mockResolvedValueOnce(gqlOk({ node: {} }));
		await expect(api.listDiscussionComments('D', 'current')).rejects.toThrow('This discussion is no longer available.');
		await expect(api.listDiscussionReplies('C', 'current')).rejects.toThrow('This comment is no longer available.');
	});

	it.each([null, 'current'])('reports a non-progressing pagination cursor of %j', async (endCursor) => {
		fetchMock.mockResolvedValue(gqlOk({ node: { replies: { ...page, pageInfo: { hasNextPage: true, endCursor } } } }));
		await expect(api.listDiscussionReplies('C', 'current')).rejects.toThrow('GitHub returned an unusable page.');
	});
});

describe('linked discussion messages', () => {
	const replies = { nodes: [], totalCount: 0 };
	const comment = { id: 'C', createdAt: '2026-01-01T00:00:00Z', replies };

	it.each([null, {}, { discussion: null }, { discussion: { id: 'OTHER' } }])('ignores missing or foreign target %j', async (node) => {
		fetchMock.mockResolvedValue(gqlOk({ node }));
		await expect(api.getLinkedDiscussionComment('D', 'C')).resolves.toBeNull();
	});

	it('returns a linked top-level comment only when it belongs to the requested discussion', async () => {
		fetchMock.mockResolvedValue(gqlOk({ node: { ...comment, discussion: { id: 'D' }, replyTo: null } }));
		await expect(api.getLinkedDiscussionComment('D', 'C')).resolves.toEqual(comment);
		const { query, variables } = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(variables).toEqual({ id: 'C' });
		expect(query).toContain('discussion { id }');
		expect(query).toContain('replyTo {');
	});

	it('keeps a linked reply within its original comment and does not move the reply cursor', async () => {
		const parent = {
			id: 'P',
			replies: { nodes: [{ id: 'B', createdAt: '2025-12-30T00:00:00Z' }], totalCount: 25, pageInfo: { endCursor: 'CUR', hasNextPage: true } }
		};
		fetchMock.mockResolvedValue(gqlOk({ node: { ...comment, discussion: { id: 'D' }, replyTo: parent } }));
		await expect(api.getLinkedDiscussionComment('D', 'C')).resolves.toEqual({
			...parent, replies: { ...parent.replies, nodes: [...parent.replies.nodes, comment] }
		});
	});
});

describe('listAdditionalDiscussionParticipants', () => {
	const actor = (login: string) => ({ login, avatarUrl: '', url: `https://github.com/${login}` });
	const author = (login: string) => ({ author: actor(login) });
	const page = <T>(nodes: T[], endCursor: string | null = null) => ({
		nodes,
		pageInfo: { hasNextPage: endCursor !== null, endCursor }
	});
	const comment = (id: string, login: string, replies = page<unknown>([])) => ({ id, ...author(login), replies });
	const discussion = (comments: ReturnType<typeof page<unknown>>) => ({ id: 'D', comments }) as Discussion;

	it('loads overflow comments and both loaded and overflow reply branches, skipping unusable authors', async () => {
		const thread = discussion(page([
			comment('loaded', 'known-comment', page([author('known-reply')], 'loaded-reply-cursor'))
		], 'comment-cursor'));
		fetchMock.mockResolvedValueOnce(gqlOk({ node: { comments: page([
			null,
			comment('first-extra-comment', 'extra-comment', page([null, author('extra-inline-reply')], 'extra-reply-cursor')),
			{ ...comment('hidden-comment', 'hidden'), isMinimized: true },
			{ ...comment('deleted-comment', 'deleted'), deletedAt: '2026-01-01' }
		], 'next-comment-cursor') } }));
		fetchMock.mockResolvedValueOnce(gqlOk({ node: { comments: page([
			comment('last-extra-comment', 'EXTRA-COMMENT'),
			{ ...comment('missing-actor-comment', 'missing'), author: null }
		]) } }));
		fetchMock.mockResolvedValueOnce(gqlOk({ node: { replies: page([author('loaded-branch-reply')]) } }));
		fetchMock.mockResolvedValueOnce(gqlOk({ node: { replies: page([author('extra-branch-reply')]) } }));

		const result = await api.listAdditionalDiscussionParticipants(thread);
		expect(result.map(({ login }) => login.toLowerCase())).toEqual([
			'extra-comment', 'extra-inline-reply', 'loaded-branch-reply', 'extra-branch-reply'
		]);
		const requests = fetchMock.mock.calls.map((call) => JSON.parse(call[1].body));
		expect(requests.map(({ variables }) => variables)).toEqual([
			{ id: 'D', after: 'comment-cursor' },
			{ id: 'D', after: 'next-comment-cursor' },
			{ id: 'loaded', after: 'loaded-reply-cursor' },
			{ id: 'first-extra-comment', after: 'extra-reply-cursor' }
		]);
		expect(requests[0].query).toContain('comments(first: 100, after: $after)');
		expect(requests[2].query).toContain('replies(first: 100, after: $after)');
	});

	it('does not query a fully loaded thread or a signed-out viewer', async () => {
		const oldCachedComment = { ...comment('legacy-comment', 'known'), replies: { nodes: [] } };
		expect(await api.listAdditionalDiscussionParticipants(discussion(page([oldCachedComment])))).toEqual([]);
		mockAuth.token = null;
		expect(await api.listAdditionalDiscussionParticipants(discussion(page([], 'comment-cursor')))).toEqual([]);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('tolerates discussions and comments vanishing during pagination', async () => {
		const removed = {
			ok: true,
			status: 200,
			json: async () => ({ data: { node: null }, errors: [{ type: 'NOT_FOUND' }] })
		};
		const thread = discussion(page([
			comment('removed', 'known-comment', page([], 'reply-cursor'))
		], 'comment-cursor'));
		fetchMock.mockResolvedValueOnce(removed).mockResolvedValueOnce(removed);
		expect(await api.listAdditionalDiscussionParticipants(thread)).toEqual([]);
	});

	it('never continues a scan under a different GitHub account', async () => {
		fetchMock.mockResolvedValueOnce(gqlOk({
			get node() {
				mockAuth.token = 'new-account';
				return { comments: page([], 'next') };
			}
		}));
		await expect(api.listAdditionalDiscussionParticipants(discussion(page([], 'first')))).rejects.toThrow(/sign-in changed/i);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
});

describe('searchMentionUsers', () => {
	it('searches by username and returns only GitHub user accounts', async () => {
		const user = { login: 'sailor-12', name: 'A. Sailor', avatarUrl: '', url: 'https://github.com/sailor-12' };
		fetchMock.mockResolvedValue(gqlOk({ search: { nodes: [user, null, {}] } }));
		expect(await api.searchMentionUsers('  @sailor-12 ')).toEqual([user]);
		const request = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(request.query).toContain('type: USER, first: 10');
		expect(request.variables).toEqual({ q: 'sailor-12 in:login type:user' });
	});

	it('skips guests, short queries, and search qualifiers', async () => {
		expect(await api.searchMentionUsers('a')).toEqual([]);
		expect(await api.searchMentionUsers('ab type:org')).toEqual([]);
		mockAuth.token = null;
		expect(await api.searchMentionUsers('ab')).toEqual([]);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe('searchDiscussions', () => {
	it('scopes the query to the configured repo', async () => {
		fetchMock.mockResolvedValue(gqlOk({ search: { discussionCount: 0, nodes: [] } }));
		const out = await api.searchDiscussions('hello');
		expect(out.discussionCount).toBe(0);
		const body = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(body.variables.q).toBe('repo:o/r hello');
	});

	it('keeps only results belonging to the forum repository', async () => {
		const local = { id: 'local', repository: { nameWithOwner: 'o/r' } };
		fetchMock.mockResolvedValue(gqlOk({ search: { discussionCount: 2, nodes: [
			local, { id: 'other', repository: { nameWithOwner: 'o/other' } }
		] } }));
		expect(await api.searchDiscussions('hello')).toEqual({ discussionCount: 1, nodes: [local] });
	});
});

describe('getDiscussionActivity', () => {
	const mention = '<a class="user-mention notranslate" data-hovercard-type="user" href="https://github.com/ALICE">@Alice</a>';
	const early = '2026-12-03T16:00:00Z';
	const later = '2026-12-03T17:00:00Z';
	const latest = '2026-12-03T18:00:00Z';
	const message = (login: string | null, createdAt = early, bodyHTML = '', isMinimized = false) => ({
		author: login === null ? null : { login },
		createdAt, bodyHTML, isMinimized
	});
	const page = <T>(nodes: T[], endCursor: string | null = null, hasNextPage = endCursor !== null) =>
		({ nodes, pageInfo: { hasNextPage, endCursor } });
	const comment = (id: string, post: ReturnType<typeof message>, replies = page<ReturnType<typeof message>>([])) =>
		({ id, ...post, replies });
	const thread = (number: number, post: ReturnType<typeof message>, comments = page<ReturnType<typeof comment>>([])) =>
		({ id: `discussion-${number}`, number, ...post, comments });
	const activity = (
		posts: ReturnType<typeof page<ReturnType<typeof thread> | null>>,
		login = 'Alice',
		repo = 'O/R'
	) => gqlOk({ viewer: { login }, repository: { nameWithOwner: repo, discussions: posts } });

	it('collects participation, mentions, incoming messages, and later own replies across all three connections', async () => {
		const onThread = vi.fn();
		fetchMock.mockResolvedValueOnce(activity(page([
			thread(1, message('ALICE', early, mention), page([
				comment('own', message('Alice', early), page([], 'reply-cursor'))
			], 'comment-cursor')),
			thread(2, message('bob', later, mention)),
			thread(3, message('bob'), page([comment('minimized', message('Bob', later, mention, true))])),
			null
		], 'discussion-cursor')))
			.mockResolvedValueOnce(gqlOk({ node: { comments: page([comment('own-later', message('alice', latest))]) } }))
			.mockResolvedValueOnce(gqlOk({ node: { replies: page([null, message('bob', later)]) } }))
			.mockImplementationOnce(async () => {
				expect(onThread.mock.calls.map(([number]) => number)).toEqual([1, 2, 3]);
				return activity(page([
					thread(4, message('bob'), page([comment('quoted', message(null, later, mention))])),
					thread(5, message('Bob'), page([comment('unrelated', message('bob', later))]))
				]));
			});

		expect(await api.getDiscussionActivity('alice', onThread)).toEqual({
			participated: [1],
			mentioned: [2, 4],
			replies: new Map([
				[1, { incoming: Date.parse(later), replied: Date.parse(latest) }],
				[2, { incoming: Date.parse(later), replied: -Infinity }],
				[4, { incoming: Date.parse(later), replied: -Infinity }]
			])
		});
		expect(onThread).toHaveBeenNthCalledWith(1, 1, {
			participated: true, mentioned: false, incoming: Date.parse(later), replied: Date.parse(latest)
		});
		expect(onThread.mock.calls.map(([number]) => number)).toEqual([1, 2, 3, 4, 5]);
		const requests = fetchMock.mock.calls.map((call) => JSON.parse(call[1].body));
		expect(requests[0].query).toContain('field: UPDATED_AT, direction: DESC');
		expect(requests[0].variables).toEqual({ owner: 'o', repo: 'r', after: null });
		expect(requests[1].variables).toEqual({ id: 'discussion-1', after: 'comment-cursor' });
		expect(requests[2].variables).toEqual({ id: 'own', after: 'reply-cursor' });
		expect(requests[3].variables).toEqual({ owner: 'o', repo: 'r', after: 'discussion-cursor' });
	});

	it('recognizes a direct reply to an owned comment in another user’s thread', async () => {
		fetchMock.mockResolvedValueOnce(activity(page([thread(7, message('bob'), page([
			comment('mine', message('alice'), page([message('Bob', later)])),
			comment('theirs', message('somebody', latest), page([message('Bob', latest)]))
		]))])));
		const activityResult = await api.getDiscussionActivity('alice');
		expect(activityResult.mentioned).toEqual([]);
		expect(activityResult.replies.get(7)).toEqual({ incoming: Date.parse(later), replied: Date.parse(early) });
	});

	it('keeps scanning when a discussion or comment vanishes between pages', async () => {
		const removed = {
			ok: true,
			status: 200,
			json: async () => ({ data: { node: null }, errors: [{ type: 'NOT_FOUND' }] })
		};
		fetchMock.mockResolvedValueOnce(activity(page([
			thread(1, message('bob'), page([
				comment('removed', message('alice'), page([], 'reply-cursor'))
			], 'comment-cursor')),
			thread(2, message('bob', later, mention))
		])))
			.mockResolvedValueOnce(removed)
			.mockResolvedValueOnce(removed);

		expect(await api.getDiscussionActivity('alice')).toEqual({
			participated: [1],
			mentioned: [2],
			replies: new Map([[2, { incoming: Date.parse(later), replied: -Infinity }]])
		});
	});

	it('refuses to use a different authenticated viewer', async () => {
		fetchMock.mockResolvedValueOnce(activity(page([]), 'bob'));
		await expect(api.getDiscussionActivity('alice')).rejects.toThrow(/sign-in changed/i);
	});

	it('refuses to use a different discussion repository', async () => {
		fetchMock.mockResolvedValueOnce(activity(page([]), 'Alice', 'outside/repo'));
		await expect(api.getDiscussionActivity('alice')).rejects.toThrow(/different discussion repository/i);
	});

	it.each([null, 'cursor'])('refuses a missing or repeated cursor (%s)', async (cursor) => {
		fetchMock.mockResolvedValueOnce(activity(page([], 'cursor')))
			.mockResolvedValueOnce(activity(page([], cursor, true)));
		await expect(api.getDiscussionActivity('alice')).rejects.toThrow(/invalid discussion activity cursor/i);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});
});

describe('createDiscussion', () => {
	const setup = () => {
		fetchMock
			.mockResolvedValueOnce(gqlOk(categoriesData([cat('a')])))
			.mockResolvedValueOnce(gqlOk({ createDiscussion: { discussion: { number: 42 } } }));
	};

	it('resolves the repo id, then creates a plain post', async () => {
		setup();
		const number = await api.createDiscussion({ categoryId: 'C', title: 'T', body: 'B' });
		expect(number).toBe(42);
		const body = JSON.parse(fetchMock.mock.calls[1][1].body);
		expect(body.variables.input).toEqual({ repositoryId: 'RID', categoryId: 'C', title: 'T', body: 'B' });
		expect(invalidateCache).toHaveBeenCalledWith('discussions');
	});

	it('prepends the article marker for articles', async () => {
		setup();
		await api.createDiscussion({ categoryId: 'C', title: 'T', body: 'B', article: true });
		const body = JSON.parse(fetchMock.mock.calls[1][1].body);
		expect(body.variables.input.body).toBe('<!-- dk:article -->\n\nB');
	});

	it('reuses the cached repo id on later posts', async () => {
		setup();
		await api.createDiscussion({ categoryId: 'C', title: 'T', body: 'B' });
		fetchMock.mockResolvedValueOnce(
			gqlOk({ createDiscussion: { discussion: { number: 43 } } })
		);
		expect(await api.createDiscussion({ categoryId: 'C', title: 'T2', body: 'B2' })).toBe(43);
		// one categories lookup + two mutations
		expect(fetchMock).toHaveBeenCalledTimes(3);
	});
});

describe('addComment', () => {
	it('sends a top-level comment', async () => {
		fetchMock.mockResolvedValue(gqlOk({ addDiscussionComment: { comment: { id: 'c' } } }));
		await api.addComment('DID', 'hello');
		const body = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(body.variables.input).toEqual({ discussionId: 'DID', body: 'hello' });
		expect(invalidateCache).toHaveBeenCalledWith('discussion');
	});

	it('sends a threaded reply', async () => {
		const reply = { id: 'c', viewerCanDelete: true };
		fetchMock.mockResolvedValue(gqlOk({ addDiscussionComment: { comment: reply } }));
		expect(await api.addComment('DID', 'hello', 'PARENT')).toEqual(reply);
		const body = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(body.query).toContain('comment { id bodyHTML createdAt viewerCanDelete');
		expect(body.variables.input).toEqual({ discussionId: 'DID', body: 'hello', replyToId: 'PARENT' });
	});
});

describe('updateDiscussion', () => {
	it('returns the confirmed edit and refreshes cached discussion views', async () => {
		const updated = { title: 'New', body: 'B2', bodyHTML: '<p>B2</p>', category: cat('a'), lastEditedAt: '2026-12-03T20:00:00Z' };
		fetchMock.mockResolvedValueOnce(gqlOk(categoriesData([cat('before')])));
		fetchMock.mockResolvedValueOnce(gqlOk({ updateDiscussion: { discussion: updated } }));
		fetchMock.mockResolvedValueOnce(gqlOk(categoriesData([cat('after')])));
		expect((await api.getOverview()).categories).toEqual([cat('before')]);
		const result = await api.updateDiscussion('DID', {
			title: 'New',
			body: 'B2',
			categoryId: 'CID'
		});
		expect(result).toEqual(updated);
		const body = JSON.parse(fetchMock.mock.calls[1][1].body);
		expect(body.query).toContain('updateDiscussion');
		expect(body.variables.input).toEqual({
			discussionId: 'DID',
			title: 'New',
			body: 'B2',
			categoryId: 'CID'
		});
		expect(invalidateCache.mock.calls).toEqual([['discussion'], ['overview'], ['profile']]);
		expect((await api.getOverview()).categories).toEqual([cat('after')]);
	});

	it('returns the edit when browser storage is blocked after GitHub confirms it', async () => {
		const updated = { title: 'Confirmed' };
		fetchMock.mockResolvedValueOnce(gqlOk({ updateDiscussion: { discussion: updated } }));
		invalidateCache.mockImplementationOnce(() => { throw new Error('Storage unavailable'); });
		await expect(api.updateDiscussion('DID', { title: 'Confirmed' })).resolves.toEqual(updated);
	});

	it.each([undefined, { updateDiscussion: null }, { updateDiscussion: { discussion: null } }])(
		'requires GitHub to confirm an edit for response %j', async (response) => {
			fetchMock.mockResolvedValueOnce(gqlOk(response));
			await expect(api.updateDiscussion('DID', { title: 'Unconfirmed' })).rejects.toThrow(/did not confirm the discussion edit/i);
			expect(invalidateCache).not.toHaveBeenCalled();
		}
	);
});

describe('discussion deletion', () => {
	it('keeps a successful deletion successful when the browser cache is unavailable', async () => {
		fetchMock.mockResolvedValue(gqlOk({ deleteDiscussion: { clientMutationId: null } }));
		invalidateCache.mockImplementationOnce(() => { throw new Error('Storage unavailable'); });
		await expect(api.deleteDiscussion('NODE-ID')).resolves.toBeUndefined();
	});

	it.each(['deleteDiscussion', 'deleteDiscussionComment'] as const)('%s uses the node ID and invalidates thread, overview and profile data', async (mutation) => {
		fetchMock.mockResolvedValueOnce(gqlOk(categoriesData([cat('before')])))
			.mockResolvedValueOnce(gqlOk({ [mutation]: { clientMutationId: null } }))
			.mockResolvedValueOnce(gqlOk(categoriesData([cat('after')])));
		expect((await api.getOverview()).categories).toEqual([cat('before')]);
		await api[mutation]('NODE-ID');
		const request = fetchMock.mock.calls[1][1];
		const body = JSON.parse(request.body);
		expect(body.query).toContain(`${mutation}(input: $input)`);
		expect(body.variables.input).toEqual({ id: 'NODE-ID' });
		expect(request.headers.Authorization).toBe('Bearer tok');
		expect(invalidateCache.mock.calls).toEqual([['discussion'], ['overview'], ['profile']]);
		expect((await api.getOverview()).categories).toEqual([cat('after')]);
	});

	it.each(['deleteDiscussion', 'deleteDiscussionComment'] as const)('%s preserves cached data when GitHub denies access', async (mutation) => {
		fetchMock.mockResolvedValue({
			ok: true,
			status: 200,
			json: async () => ({ errors: [{ type: 'FORBIDDEN', message: 'Permission to delete denied' }] })
		});
		await expect(api[mutation]('NODE-ID')).rejects.toThrow('Permission to delete denied');
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(invalidateCache).not.toHaveBeenCalled();
	});

	it.each(['deleteDiscussion', 'deleteDiscussionComment'] as const)('%s requires GitHub to confirm the deletion', async (mutation) => {
		fetchMock.mockResolvedValue(gqlOk({ [mutation]: null }));
		await expect(api[mutation]('NODE-ID')).rejects.toThrow(/did not confirm/i);
		expect(invalidateCache).not.toHaveBeenCalled();
	});
});

describe('reactions and upvotes', () => {
	it('reads users for one reaction and passes through the pagination cursor', async () => {
		const actor = { login: 'sailor', avatarUrl: 'https://example.com/avatar', url: 'https://github.com/sailor' };
		const pageInfo = { endCursor: 'NEXT', hasNextPage: true };
		fetchMock.mockResolvedValue(gqlOk({
			node: {
				reactions: { totalCount: 30, pageInfo, nodes: [{ user: actor }, { user: null }, null] }
			}
		}));

		await expect(api.listReactionActors('SID', 'HEART')).resolves.toEqual({
			actors: [actor], totalCount: 30, pageInfo
		});
		await api.listReactionActors('SID', 'HEART', pageInfo.endCursor);
		const first = JSON.parse(fetchMock.mock.calls[0][1].body);
		const next = JSON.parse(fetchMock.mock.calls[1][1].body);
		expect(first.query).toContain('... on Reactable');
		expect(first.query).toContain('reactions(content: $content, first: 25, after: $after)');
		expect(first.variables).toEqual({ id: 'SID', content: 'HEART', after: null });
		expect(next.variables).toEqual({ id: 'SID', content: 'HEART', after: 'NEXT' });
		expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer tok');
		expect(invalidateCache).not.toHaveBeenCalled();
	});

	it('returns an empty list when GitHub returns no reaction nodes', async () => {
		const pageInfo = { endCursor: null, hasNextPage: false };
		fetchMock.mockResolvedValue(gqlOk({ node: { reactions: { totalCount: 0, pageInfo, nodes: null } } }));
		await expect(api.listReactionActors('SID', 'EYES')).resolves.toEqual({
			actors: [], totalCount: 0, pageInfo
		});
	});

	it.each([null, {}])('reports unavailable reactions for node %j', async (node) => {
		fetchMock.mockResolvedValue(gqlOk({ node }));
		await expect(api.listReactionActors('SID', 'HEART')).rejects.toThrow(/unavailable/i);
	});

	it('requires GitHub sign-in to read reaction users', async () => {
		mockAuth.token = null;
		await expect(api.listReactionActors('SID', 'HEART')).rejects.toThrow(/Sign in/);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each([
		[true, 'addReaction'],
		[false, 'removeReaction']
	])('toggleReaction(on=%s) calls %s', async (on, mutation) => {
		fetchMock.mockResolvedValue(gqlOk({ [mutation]: {} }));
		await api.toggleReaction('SID', 'HEART', on as boolean);
		const body = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(body.query).toContain(mutation);
		expect(body.variables.input).toEqual({ subjectId: 'SID', content: 'HEART' });
	});

	it.each([
		[true, 'addUpvote'],
		[false, 'removeUpvote']
	])('toggleUpvote(on=%s) calls %s', async (on, mutation) => {
		fetchMock.mockResolvedValue(gqlOk({ [mutation]: {} }));
		await api.toggleUpvote('SID', on as boolean);
		const body = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(body.query).toContain(mutation);
		expect(body.variables.input).toEqual({ subjectId: 'SID' });
		expect(invalidateCache).toHaveBeenCalledWith('discussion');
	});
});

describe('user profiles', () => {
	const gqlWithErrors = (data: unknown, errors: unknown[]) => ({
		ok: true,
		status: 200,
		json: async () => ({ data, errors })
	});

	const ownPost = (id: string, login = 'Alice') => ({
		id,
		author: { login },
		repository: { nameWithOwner: 'o/r' }
	});

	const ownComment = (id: string, login = 'Alice', repo = 'o/r') => ({
		id,
		bodyText: 'hi',
		createdAt: '2026-01-01T00:00:00Z',
		author: login ? { login } : null,
		discussion: { number: 1, title: 'T', repository: { nameWithOwner: repo } }
	});

	const profileUser = (over: Record<string, unknown> = {}) => ({
		login: 'alice',
		name: 'Alice',
		avatarUrl: 'a.png',
		url: 'https://github.com/alice',
		bio: 'hey',
		createdAt: '2020-01-01T00:00:00Z',
		repository: { object: { text: '# readme' } },
		repositoryDiscussions: {
			totalCount: 2,
			pageInfo: { endCursor: 'C', hasNextPage: false },
			nodes: [ownPost('d1'), ownPost('d2')]
		},
		repositoryDiscussionComments: {
			totalCount: 2,
			nodes: [ownComment('c1'), ownComment('c2')]
		},
		...over
	});

	// every profile call resolves the repo id first (one overview round-trip)
	const setup = (profileResponse: unknown) => {
		fetchMock.mockResolvedValueOnce(gqlOk(categoriesData([cat('a')])));
		fetchMock.mockResolvedValueOnce(profileResponse as never);
	};

	describe('getUserProfile', () => {
		it('returns identity, readme, posts, and comments (case-insensitive author match)', async () => {
			setup(gqlOk({ user: profileUser() }));
			const profile = await api.getUserProfile('alice');
			expect(profile).toMatchObject({
				login: 'alice',
				name: 'Alice',
				readme: '# readme',
				discussions: { totalCount: 2 },
				comments: { totalCount: 2 }
			});
			expect(profile.discussions.nodes.map((n) => n.id)).toEqual(['d1', 'd2']);
			expect(profile.comments.nodes.map((n) => n.id)).toEqual(['c1', 'c2']);
			const body = JSON.parse(fetchMock.mock.calls[1][1].body);
			expect(body.variables).toMatchObject({ login: 'alice', repositoryId: 'RID', first: 25 });
		});

		it('drops posts and comments leaked from other authors or repos, degrading counts', async () => {
			setup(
				gqlOk({
					user: profileUser({
						repositoryDiscussions: {
							totalCount: 9,
							pageInfo: { endCursor: 'C', hasNextPage: false },
							nodes: [ownPost('d1'), ownPost('leak-author', 'mallory')]
						},
						repositoryDiscussionComments: {
							totalCount: 9,
							nodes: [
								ownComment('c1'),
								ownComment('leak-author', 'mallory'),
								ownComment('leak-repo', 'Alice', 'other/repo'),
								ownComment('leak-ghost', '')
							]
						}
					})
				})
			);
			const profile = await api.getUserProfile('alice');
			expect(profile.discussions.totalCount).toBe(1);
			expect(profile.discussions.nodes.map((n) => n.id)).toEqual(['d1']);
			expect(profile.comments.totalCount).toBe(1);
			expect(profile.comments.nodes.map((n) => n.id)).toEqual(['c1']);
		});

		it('returns a null readme when the profile repo is missing (tolerated NOT_FOUND)', async () => {
			setup(
				gqlWithErrors({ user: profileUser({ repository: null }) }, [
					{ type: 'NOT_FOUND', message: "Could not resolve to a Repository with the name 'alice/alice'." }
				])
			);
			const profile = await api.getUserProfile('alice');
			expect(profile.readme).toBeNull();
		});

		it('returns a null readme when the repo exists without a README', async () => {
			setup(gqlOk({ user: profileUser({ repository: { object: null } }) }));
			expect((await api.getUserProfile('alice')).readme).toBeNull();
		});

		it('still rejects on non-NOT_FOUND errors', async () => {
			setup(gqlWithErrors({ user: profileUser() }, [{ type: 'FORBIDDEN', message: 'nope' }]));
			await expect(api.getUserProfile('alice')).rejects.toThrow('nope');
		});

		it('rejects when NOT_FOUND comes without data', async () => {
			setup(gqlWithErrors(null, [{ type: 'NOT_FOUND', message: 'gone' }]));
			await expect(api.getUserProfile('alice')).rejects.toThrow('gone');
		});

		it('throws a 404 when the user does not exist', async () => {
			setup(
				gqlWithErrors({ user: null }, [
					{ type: 'NOT_FOUND', message: "Could not resolve to a User with the login of 'nobody'." }
				])
			);
			await expect(api.getUserProfile('nobody')).rejects.toThrow(/User not found/);
		});
	});

	describe('listUserDiscussions', () => {
		it('pages with the cursor and filters leaked nodes', async () => {
			setup(
				gqlOk({
					user: {
						repositoryDiscussions: {
							totalCount: 9,
							pageInfo: { endCursor: 'C2', hasNextPage: true },
							nodes: [ownPost('d3'), ownPost('leak', 'mallory')]
						}
					}
				})
			);
			const out = await api.listUserDiscussions('alice', 'CUR');
			expect(out.pageInfo).toEqual({ endCursor: 'C2', hasNextPage: true });
			expect(out.totalCount).toBe(1);
			expect(out.nodes.map((n) => n.id)).toEqual(['d3']);
			const body = JSON.parse(fetchMock.mock.calls[1][1].body);
			expect(body.variables).toMatchObject({ login: 'alice', after: 'CUR', repositoryId: 'RID' });
		});

		it('trusts the server totalCount when nothing was dropped', async () => {
			setup(
				gqlOk({
					user: {
						repositoryDiscussions: {
							totalCount: 7,
							pageInfo: { endCursor: null, hasNextPage: false },
							nodes: [ownPost('d1')]
						}
					}
				})
			);
			expect((await api.listUserDiscussions('alice', null)).totalCount).toBe(7);
		});

		it('throws a 404 when the user does not exist', async () => {
			setup(gqlOk({ user: null }));
			await expect(api.listUserDiscussions('nobody', null)).rejects.toThrow(/User not found/);
		});
	});
});

describe('renderMarkdown', () => {
	it('POSTs to the markdown API with auth and returns HTML', async () => {
		fetchMock.mockResolvedValue({ ok: true, status: 200, text: async () => '<p>hi</p>' });
		expect(await api.renderMarkdown('hi')).toBe('<p>hi</p>');
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe('https://api.github.com/markdown');
		expect(init.headers.Authorization).toBe('Bearer tok');
		expect(JSON.parse(init.body)).toMatchObject({ text: 'hi', mode: 'gfm', context: 'o/r' });
	});

	it('omits the auth header when signed out', async () => {
		mockAuth.token = null;
		fetchMock.mockResolvedValue({ ok: true, status: 200, text: async () => 'x' });
		await api.renderMarkdown('hi');
		expect(fetchMock.mock.calls[0][1].headers.Authorization).toBeUndefined();
	});

	it('honours an explicit mode and context (profile READMEs)', async () => {
		fetchMock.mockResolvedValue({ ok: true, status: 200, text: async () => 'x' });
		await api.renderMarkdown('hi', { context: 'alice/alice', mode: 'markdown' });
		expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
			mode: 'markdown',
			context: 'alice/alice'
		});
	});

	it('requires opt-in before retrying a permission failure anonymously', async () => {
		const json = vi.fn().mockResolvedValue({ message: 'Resource not accessible by integration' });
		fetchMock.mockResolvedValue({ ok: false, status: 403, json });
		await expect(api.renderMarkdown('hi')).rejects.toThrow(/preview failed/i);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(json).not.toHaveBeenCalled();
	});

	it.each([
		'Resource not accessible by integration',
		'Resource not accessible by personal access token'
	])('retries a public preview anonymously after GitHub responds with %s', async (message) => {
		fetchMock
			.mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({ message }) })
			.mockResolvedValueOnce({ ok: true, status: 200, text: async () => '<p>hi</p>' });
		const options = { publicFallback: true, context: 'alice/project', mode: 'gfm' as const };
		await expect(api.renderMarkdown('hi', options)).resolves.toBe('<p>hi</p>');

		expect(fetchMock).toHaveBeenCalledTimes(2);
		const [[firstUrl, initial], [secondUrl, retry]] = fetchMock.mock.calls;
		expect(secondUrl).toBe(firstUrl);
		expect(initial.headers.Authorization).toBe('Bearer tok');
		expect(retry).toEqual({
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: initial.body
		});
	});

	it.each([
		[401, 'Bad credentials'],
		[403, 'You have exceeded a secondary rate limit.'],
		[429, 'API rate limit exceeded']
	])('does not retry a %i response that says %s', async (status, message) => {
		fetchMock.mockResolvedValue({ ok: false, status, json: async () => ({ message }) });
		await expect(api.renderMarkdown('hi', { publicFallback: true })).rejects.toThrow(/preview failed/i);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('does not retry when the permission response is unreadable', async () => {
		fetchMock.mockResolvedValue({ ok: false, status: 403, json: async () => { throw new Error('Invalid JSON'); } });
		await expect(api.renderMarkdown('hi', { publicFallback: true })).rejects.toThrow(/preview failed/i);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('does not retry a failed anonymous request', async () => {
		mockAuth.token = null;
		fetchMock.mockResolvedValue({ ok: false, status: 403 });
		await expect(api.renderMarkdown('hi', { publicFallback: true })).rejects.toThrow(/preview failed/i);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('does not retry a network failure', async () => {
		fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
		await expect(api.renderMarkdown('hi', { publicFallback: true })).rejects.toThrow(/failed to fetch/i);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
});
