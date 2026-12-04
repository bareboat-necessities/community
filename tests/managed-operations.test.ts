import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readForumOperations } from '../managed/build-operations.mjs';
import { executeForumMarkdown, executeForumOperation } from '../managed/operations.js';
import { queryGitHub } from '../managed/github.js';

vi.mock('../managed/github.js', () => ({ queryGitHub: vi.fn() }));

const upstream = vi.mocked(queryGitHub);
const operations = new Set(readForumOperations('src/lib/github/api.ts'));
const forum = { owner: 'example-org', repo: 'example-project', nodeId: 'R_verified' };
const repository = { id: forum.nodeId, nameWithOwner: `${forum.owner}/${forum.repo}`, isPrivate: false };
const token = 'server-token';

function select(marker: string, otherMarker = '') {
	const query = [...operations].find((document) => document.includes(marker) && document.includes(otherMarker));
	if (!query) throw new Error(`The managed build omitted ${marker}.`);
	return query;
}

function dispatch(query: string, variables: Record<string, unknown>) {
	return executeForumOperation({ forum, token, body: { query, variables }, operations });
}

function parent(id = 'D_mine', overrides: Record<string, unknown> = {}) {
	return { id, __typename: 'Discussion', author: { login: 'post-author' }, repository, ...overrides };
}

function proof(nodes: unknown[], login = 'post-author') {
	return { data: { nodes, viewer: { login } } };
}

beforeEach(() => upstream.mockReset());
afterEach(() => vi.unstubAllGlobals());

describe('managed GraphQL operation permissions', () => {
	it('registers all discussion, moderation, and reactions operation variants', () => {
		for (const mutation of [
			'addDiscussionComment', 'addReaction', 'addUpvote', 'createDiscussion',
			'deleteDiscussion', 'deleteDiscussionComment', 'removeReaction', 'removeUpvote', 'updateDiscussion'
		]) {
			expect(select(`${mutation}(input: $input)`)).toMatch(/^mutation/);
		}
		expect(select('discussions(first: $first', 'UPDATED_AT')).toContain('discussionCategories');
		expect(select('discussions(first: $first', 'CREATED_AT')).toContain('discussionCategories');
		expect([...operations].filter((query) => query.includes('node(id: $id)')).length).toBeGreaterThan(4);
	});

	it('rejects freeform queries and unexpected variable keys before calling GitHub', async () => {
		const query = select('discussion(number: $number)');
		const input = { owner: forum.owner, repo: forum.repo, number: 1 };
		await expect(dispatch(`${query}\nquery { viewer { email } }`, input)).rejects.toMatchObject({ status: 403 });
		await expect(dispatch(query, { ...input, extra: 'value' })).rejects.toMatchObject({ status: 400 });
		await expect(dispatch(query, { ...input, number: '1' })).rejects.toMatchObject({ status: 400 });
		await expect(dispatch(query, { ...input, repo: 'other-repo' })).rejects.toMatchObject({ status: 403 });
		expect(upstream).not.toHaveBeenCalled();
	});

	it('forwards approved repository operations using only the server token', async () => {
		const query = select('discussion(number: $number)');
		const variables = { owner: forum.owner, repo: forum.repo, number: 1 };
		const result = { data: { repository: { discussion: { id: 'D_mine' } } } };
		upstream.mockResolvedValueOnce(result);
		await expect(dispatch(query, variables)).resolves.toEqual(result);
		expect(upstream).toHaveBeenCalledWith(token, query, variables);
	});

	it('rejects registered query documents targeting external or private discussion nodes', async () => {
		const query = select('node(id: $id)', 'comments(first:');
		for (const repo of [
			{ ...repository, id: 'R_other' },
			{ ...repository, isPrivate: true },
			{ ...repository, nameWithOwner: 'example-org/renamed' }
		]) {
			upstream.mockResolvedValueOnce(proof([parent('D_mine', { repository: repo })]));
			await expect(dispatch(query, { id: 'D_mine', after: 'cursor' })).rejects.toMatchObject({ status: 403 });
		}
		expect(upstream.mock.calls).toHaveLength(3);
		expect(upstream.mock.calls.every(([, document]) => /nodes\(ids: \$ids\)/.test(document))).toBe(true);
	});

	it('links comment and reply mutations to the identical authorized discussion', async () => {
		const query = select('addDiscussionComment(input: $input)');
		const reply = (discussion: string) => ({ id: 'DC_reply', __typename: 'DiscussionComment', discussion: { id: discussion, repository } });
		const input = { discussionId: 'D_mine', replyToId: 'DC_reply', body: 'text' };
		upstream.mockResolvedValueOnce(proof([parent(), reply('D_second')]));
		await expect(dispatch(query, { input })).rejects.toMatchObject({ status: 403 });
		upstream.mockResolvedValueOnce(proof([parent(), reply('D_mine')])).mockResolvedValueOnce({ data: { addDiscussionComment: {} } });
		await expect(dispatch(query, { input })).resolves.toEqual({ data: { addDiscussionComment: {} } });
		expect(upstream).toHaveBeenLastCalledWith(token, query, { input });
	});

	it('requires immutable repository identity and a forum category when creating', async () => {
		const query = select('createDiscussion(input: $input)');
		const input = { repositoryId: forum.nodeId, categoryId: 'CAT_mine', title: 'a title', body: 'a body' };
		await expect(dispatch(query, { input: { ...input, repositoryId: 'R_other' } })).rejects.toMatchObject({ status: 403 });
		await expect(dispatch(query, { input: { ...input, ignored: 'value' } })).rejects.toMatchObject({ status: 400 });
		expect(upstream).not.toHaveBeenCalled();
		const categories = (id: string) => ({ data: { repository: { ...repository, discussionCategories: { nodes: [{ id }] } } } });
		upstream.mockResolvedValueOnce(categories('CAT_other'));
		await expect(dispatch(query, { input })).rejects.toMatchObject({ status: 403 });
		upstream.mockResolvedValueOnce(categories('CAT_mine')).mockResolvedValueOnce({ data: { createDiscussion: {} } });
		await expect(dispatch(query, { input })).resolves.toEqual({ data: { createDiscussion: {} } });
	});

	it('requires author or repository administrator for reactor identities across the proxy', async () => {
		const query = select('reactions(content: $content');
		const variables = { id: 'D_mine', content: 'HEART', after: null };
		upstream.mockResolvedValueOnce(proof([parent()], 'visitor'));
		await expect(dispatch(query, variables)).rejects.toMatchObject({ status: 403 });
		upstream.mockResolvedValueOnce(proof([parent()])).mockResolvedValueOnce({ data: { node: {} } });
		await expect(dispatch(query, variables)).resolves.toEqual({ data: { node: {} } });
		upstream.mockResolvedValueOnce(proof([parent('D_mine', { repository: { ...repository, viewerPermission: 'ADMIN' } })], 'admin'));
		upstream.mockResolvedValueOnce({ data: { node: {} } });
		await expect(dispatch(query, variables)).resolves.toEqual({ data: { node: {} } });
	});

	it('rejects cross-forum search qualifiers and discards mismatched search results', async () => {
		const query = select('type: DISCUSSION');
		const prefix = `repo:${repository.nameWithOwner}`;
		for (const term of [
			'repo:example-org/other results', `${prefix} results repo:other-org/secret`, `${prefix} results OR org:other-org`
		]) await expect(dispatch(query, { q: term })).rejects.toMatchObject({ status: 403 });
		expect(upstream).not.toHaveBeenCalled();
		const expected = { id: 'D_mine', repository };
		upstream.mockResolvedValueOnce({ data: { search: { discussionCount: 2, nodes: [expected, parent('D_external', { repository: { nameWithOwner: 'other-org/other' } })] } } });
		await expect(dispatch(query, { q: `${prefix} Atoms3r` })).resolves.toEqual({ data: { search: { discussionCount: 1, nodes: [expected] } } });
	});

	it('proxies public profiles without reading profile-repository contents and removes mismatched activity', async () => {
		const query = select('HEAD:README.md');
		const variables = { login: 'post-author', repositoryId: forum.nodeId, first: 25 };
		const matching = parent();
		upstream.mockResolvedValueOnce({ data: { user: {
			login: 'post-author',
			repositoryDiscussions: { totalCount: 2, nodes: [matching, parent('D_two', { author: { login: 'different-person' } })] },
			repositoryDiscussionComments: { totalCount: 1, nodes: [{ author: matching.author, discussion: { repository: { nameWithOwner: 'unrelated/repo' } } }] }
		} } });
		await expect(dispatch(query, variables)).resolves.toEqual({ data: { user: {
			login: 'post-author',
			repositoryDiscussions: { totalCount: 1, nodes: [matching] },
			repositoryDiscussionComments: { totalCount: 0, nodes: [] }
		} } });
		expect(upstream.mock.calls[0][1]).not.toContain('README.md');
	});

	it('uses the forum context for Markdown and rejects unsupported options', async () => {
		const fetchStub = vi.fn().mockResolvedValue(new Response('<p>Hello</p>'));
		vi.stubGlobal('fetch', fetchStub);
		await expect(executeForumMarkdown({ forum, token, body: { text: 'Hello', mode: 'bad' } })).rejects.toMatchObject({ status: 400 });
		await expect(executeForumMarkdown({ forum, token, body: { text: 'Hello', mode: 'gfm', context: 'outside/forum' } })).resolves.toBe('<p>Hello</p>');
		const [url, request] = fetchStub.mock.calls[0];
		expect(url).toBe('https://api.github.com/markdown');
		expect(request.redirect).toBe('error');
		expect(JSON.parse(request.body)).toEqual({ text: 'Hello', mode: 'gfm', context: repository.nameWithOwner });
	});
});
