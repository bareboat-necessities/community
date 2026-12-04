import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { clearCache, invalidateCache, setCacheScope } = vi.hoisted(() => ({
	clearCache: vi.fn(),
	invalidateCache: vi.fn(),
	setCacheScope: vi.fn()
}));
vi.mock('$lib/cache', () => ({ clearCache, invalidateCache, setCacheScope }));

const forum = {
	owner: 'coastal-group',
	repo: 'safe-harbor',
	basePath: '/f/coastal-group/safe-harbor',
	sourceUrl: 'https://github.com/example/discussion-kit'
};
const viewer = { login: 'alice', name: 'Alice', avatarUrl: 'https://example.com/a', url: 'https://github.com/alice' };
const fetchMock = vi.fn<typeof fetch>();

function addBootstrap() {
	const script = document.createElement('script');
	script.id = 'managed-forum';
	script.type = 'application/json';
	script.textContent = JSON.stringify(forum);
	document.head.append(script);
}

beforeEach(() => {
	vi.resetModules();
	vi.clearAllMocks();
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
	localStorage.clear();
	sessionStorage.clear();
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	document.getElementById('managed-forum')?.remove();
});

describe('managed forum bootstrap', () => {
	it('uses its selected repository and publishing source with isolated managed defaults', async () => {
		addBootstrap();
		await expect(import('$lib/managed')).resolves.toMatchObject({ managedForum: forum });
		const { forumConfig, configIncomplete, githubForumUrl } = await import('$lib/config');
		expect(forumConfig).toMatchObject({
			site: { name: 'safe-harbor Discussions', headerName: forum.repo, sourceUrl: forum.sourceUrl },
			repo: { owner: forum.owner, name: forum.repo },
			auth: { allowToken: false, oauth: { clientId: '', proxyUrl: '', attachmentUrl: '' } },
			archive: { enabled: false },
			content: { articles: { enabled: false } }
		});
		expect(configIncomplete).toBe(false);
		expect(githubForumUrl).toBe('https://github.com/coastal-group/safe-harbor/discussions');
	});

	it('uses build defaults when the bootstrap is unavailable outside a browser', async () => {
		vi.stubGlobal('document', undefined);
		await expect(import('$lib/managed')).resolves.toMatchObject({ managedForum: null });
	});

	it('handles missing bootstrap text', async () => {
		const script = document.createElement('script');
		Object.defineProperty(script, 'textContent', { value: null });
		vi.spyOn(document, 'getElementById').mockReturnValue(script);
		await expect(import('$lib/managed')).resolves.toMatchObject({ managedForum: null });
	});
});

describe('managed forum session', () => {
	it('restores an HTTP-only session once without touching any browser GitHub token', async () => {
		addBootstrap();
		const storageKey = `discussion-kit:${forum.owner}/${forum.repo}:oauth-token`;
		sessionStorage.setItem(storageKey, 'leftover-from-a-self-hosted-forum');
		fetchMock.mockResolvedValueOnce(Response.json({ viewer }));
		const { auth } = await import('$lib/github/auth.svelte');
		await auth.init();
		await auth.init();
		expect(auth).toMatchObject({ loading: false, oauthAvailable: true, canSignIn: true, signedIn: true, viewer, token: 'managed:alice' });
		expect(sessionStorage.getItem(storageKey)).toBe('leftover-from-a-self-hosted-forum');
		expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/auth/session', { cache: 'no-store' });
		expect(setCacheScope).toHaveBeenCalledExactlyOnceWith(viewer.login);
	});

	it.each([
		() => Promise.resolve(new Response(null, { status: 401 })),
		() => Promise.resolve(Response.json({ viewer: null })),
		() => Promise.reject(new Error('network unavailable')),
		() => Promise.resolve(new Response('not JSON'))
	])('remains signed out when session setup is unavailable (%#)', async (sessionResponse) => {
		addBootstrap();
		fetchMock.mockImplementation(sessionResponse);
		const { auth } = await import('$lib/github/auth.svelte');
		await auth.init();
		expect(auth).toMatchObject({ loading: false, signedIn: false, token: null, viewer: null });
		expect(setCacheScope).not.toHaveBeenCalled();
	});

	it('ignores a pending HTTP response after sign-out and clears the session server-side', async () => {
		addBootstrap();
		let resolve!: (response: Response) => void;
		fetchMock.mockReturnValueOnce(new Promise((fulfill) => { resolve = fulfill; }));
		fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
		const { auth } = await import('$lib/github/auth.svelte');
		const init = auth.init();
		auth.signOut();
		resolve(Response.json({ viewer }));
		await init;
		expect(auth).toMatchObject({ loading: false, signedIn: false, token: null, viewer: null });
		expect(fetchMock).toHaveBeenNthCalledWith(2, '/auth/sign-out', { method: 'POST' });
		expect(clearCache).toHaveBeenCalledTimes(1);
		expect(setCacheScope).toHaveBeenCalledExactlyOnceWith(null);
	});

	it('ignores stale session JSON and remains signed out if the sign-out request fails', async () => {
		addBootstrap();
		let resolve!: (data: { viewer: typeof viewer }) => void;
		const read = vi.fn(() => new Promise((fulfill) => { resolve = fulfill; }));
		fetchMock.mockResolvedValueOnce({ ok: true, json: read } as unknown as Response);
		fetchMock.mockRejectedValueOnce(new Error('network unavailable'));
		const { auth } = await import('$lib/github/auth.svelte');
		const init = auth.init();
		await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
		auth.signOut();
		resolve({ viewer });
		await init;
		expect(auth.loading).toBe(false);
		expect(auth.viewer).toBeNull();
		expect(setCacheScope).toHaveBeenCalledExactlyOnceWith(null);
	});

	it('routes sign-in through the server and only returns to the selected forum', async () => {
		addBootstrap();
		const { auth } = await import('$lib/github/auth.svelte');
		const assign = vi.fn();
		const origin = 'https://forum.example';
		vi.stubGlobal('location', { origin, href: `${origin}${forum.basePath}`, assign });
		for (const [target, expected] of [
			[undefined, forum.basePath],
			[`${forum.basePath}/d/7?q=steam#reply`, `${forum.basePath}/d/7?q=steam#reply`],
			[`${forum.basePath}-other/d/7`, forum.basePath],
			[`https://different.example${forum.basePath}/d/7`, forum.basePath]
		]) {
			await auth.beginOAuth('ignored-in-managed-mode', target);
			const attempted = new URL(assign.mock.lastCall![0], origin);
			expect(attempted.pathname).toBe('/auth/start');
			expect(attempted.searchParams.get('returnTo')).toBe(expected);
		}
		expect(sessionStorage.length).toBe(0);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe('managed forum transport', () => {
	it('sends GraphQL and Markdown only to the same forum with no bearer header', async () => {
		addBootstrap();
		const discussion = { id: 'D_7', title: 'Harbor notices' };
		fetchMock.mockResolvedValueOnce(Response.json({ viewer }))
			.mockResolvedValueOnce(Response.json({ data: { repository: { discussion } } }))
			.mockResolvedValueOnce(new Response('<p>Anchor</p>'));
		const { auth } = await import('$lib/github/auth.svelte');
		const { getDiscussion, renderMarkdown } = await import('$lib/github/api');
		await auth.init();
		await expect(getDiscussion(7)).resolves.toEqual(discussion);
		await expect(renderMarkdown('Anchor')).resolves.toBe('<p>Anchor</p>');
		for (const [index, path] of [[1, 'graphql'], [2, 'markdown']] as const) {
			const [url, request] = fetchMock.mock.calls[index];
			expect(url).toBe(`${forum.basePath}/api/${path}`);
			expect(request?.method).toBe('POST');
			expect(new Headers(request?.headers).get('authorization')).toBeNull();
		}
		expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string).variables).toEqual({ owner: forum.owner, repo: forum.repo, number: 7 });
		expect(JSON.parse(fetchMock.mock.calls[2][1]!.body as string)).toEqual({ text: 'Anchor', mode: 'gfm', context: `${forum.owner}/${forum.repo}` });
	});

	it('fetches section navigation from the selected forum instead of the build profile', async () => {
		addBootstrap();
		const navigation = { categorySlugs: ['all'], sections: [{ name: 'All', categorySlugs: ['all'] }] };
		fetchMock.mockResolvedValueOnce(Response.json(navigation));
		const { fetchDiscussionNavigation } = await import('$lib/archive/client');
		await expect(fetchDiscussionNavigation(null)).resolves.toEqual(navigation);
		expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${forum.basePath}/discussion-navigation.json`, { cache: 'no-cache' });
	});
});
