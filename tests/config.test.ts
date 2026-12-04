import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fallbackLogo from '$lib/assets/favicon.svg';
import { buildThemeCss, mergeConfig, resolveForumUrls } from '$lib/config/schema';

beforeEach(() => vi.resetModules());
afterEach(() => {
	vi.unstubAllEnvs();
	vi.doUnmock('$forum-config');
});

describe('resolved config', () => {
	it('loads the neutral starter without sending visitors to a preconfigured project', async () => {
		const { configIncomplete, forumConfig, githubForumUrl, githubDiscussionUrl, githubNewDiscussionUrl, siteLogoUrl, siteSourceUrl, themeCss } =
			await import('$lib/config');
		expect(configIncomplete).toBe(true);
		expect(forumConfig.repo).toEqual({ owner: '', name: '', discussionBoardUrl: '' });
		expect(forumConfig.site.headerName).toBe('Discussion Kit');
		expect(forumConfig.content.topics.githubOnly).toEqual([]);
		expect(forumConfig.archive.enabled).toBe(false);
		expect(forumConfig.auth.allowToken).toBe(true);
		expect(githubForumUrl).toBe('https://github.com/');
		expect(githubDiscussionUrl(42)).toBe(githubForumUrl);
		expect(githubNewDiscussionUrl()).toBe(githubForumUrl);
		expect(siteSourceUrl).toBe('');
		expect(siteLogoUrl).toBe(fallbackLogo);
		expect(themeCss).toBe('');
	});

	it('lets the starter target another organization and use that deployment’s configured OAuth endpoints', async () => {
		vi.stubEnv('VITE_DISCUSSIONS_REPOSITORY', 'example-org/example-project');
		vi.stubEnv('VITE_GITHUB_APP_CLIENT_ID', 'client-123');
		vi.stubEnv('VITE_GITHUB_OAUTH_PROXY_URL', 'https://login.example.org/exchange');
		vi.stubEnv('VITE_DISCUSSIONS_ATTACHMENT_URL', 'https://files.example.org/attachments');
		const { forumConfig, configIncomplete, githubForumUrl, githubDiscussionUrl, githubNewDiscussionUrl } =
			await import('$lib/config');
		expect(configIncomplete).toBe(false);
		expect(forumConfig.auth.oauth).toEqual({
			clientId: 'client-123',
			proxyUrl: 'https://login.example.org/exchange',
			attachmentUrl: 'https://files.example.org/attachments'
		});
		expect(githubForumUrl).toBe('https://github.com/example-org/example-project/discussions');
		expect(githubDiscussionUrl(42)).toBe(`${githubForumUrl}/42`);
		expect(githubNewDiscussionUrl()).toBe(`${githubForumUrl}/new/choose`);
		expect(githubNewDiscussionUrl('field notes')).toBe(`${githubForumUrl}/new?category=field+notes`);
	});

	it('preserves the current branded deployment through its profile', async () => {
		const managed = 'https://bbn-community-sign-in.chic-owlet-8340.chatgpt.site';
		vi.stubEnv('VITE_GITHUB_OAUTH_PROXY_URL', `${managed}/exchange`);
		vi.stubEnv('VITE_DISCUSSIONS_ATTACHMENT_URL', '');
		vi.stubEnv('VITE_DISCUSSIONS_REPOSITORY', 'example-org/example-project');
		vi.doMock('$forum-config', async () => ({
			default: (await import('../deployments/bareboat-necessities')).default
		}));
		const { forumConfig, githubForumUrl, githubDiscussionUrl, githubRepositoryDiscussionsUrl, githubNewDiscussionUrl,
			projectHomeUrl, siteLogoUrl, heroImageUrl, siteSourceUrl, themeCss } = await import('$lib/config');
		expect(forumConfig.site.headerName).toBe('Bareboat Necessities');
		expect(forumConfig.site.name).toBe('Bareboat Necessities Community');
		expect(forumConfig.auth.allowToken).toBe(false);
		expect(forumConfig.auth.oauth.attachmentUrl).toBe(`${managed}/attachments`);
		expect(forumConfig.archive).toEqual({ enabled: true, dataBranch: 'discussion-archive' });
		expect(forumConfig.content.topics.githubOnly).toEqual(['polls']);
		expect(forumConfig.content.sections.map(({ name }) => name)).toEqual(['Applications', 'Developers', 'Sensors', 'Showcase']);
		expect(forumConfig.content.articles.enabled).toBe(false);
		expect(githubForumUrl).toBe('https://github.com/orgs/bareboat-necessities/discussions');
		const canonical = 'https://github.com/bareboat-necessities/lysmarine_gen/discussions';
		expect(githubRepositoryDiscussionsUrl).toBe(canonical);
		expect(githubDiscussionUrl(42)).toBe(`${canonical}/42`);
		expect(githubNewDiscussionUrl('polls')).toBe(`${canonical}/new?category=polls`);
		expect(projectHomeUrl).toBe('https://bareboat-necessities.github.io/');
		expect(siteLogoUrl).toBe(`${projectHomeUrl}images/bareboat-necessities-logo.svg`);
		expect(heroImageUrl).toBe(`${projectHomeUrl}images/dockline.jpg`);
		expect(siteSourceUrl).toBe('https://github.com/bareboat-necessities/community');
		expect(themeCss).toBe(buildThemeCss(forumConfig.theme));
		expect(themeCss).toContain(':root{--fd-background:');
		expect(themeCss).toContain('.dark{--fd-background:');
	});

	it('uses deployment OAuth variables for a custom profile unless it explicitly overrides them', async () => {
		vi.stubEnv('VITE_GITHUB_APP_CLIENT_ID', 'deployment-client');
		vi.stubEnv('VITE_GITHUB_OAUTH_PROXY_URL', 'https://login.example.org/exchange');
		vi.stubEnv('VITE_DISCUSSIONS_ATTACHMENT_URL', 'https://files.example.org/attachments');
		vi.doMock('$forum-config', () => ({ default: {
			site: { name: 'Example Project' },
			auth: { oauth: { clientId: 'profile-client', proxyUrl: 'https://profile.example.org/exchange' } }
		} }));
		const { forumConfig } = await import('$lib/config');
		expect(forumConfig.auth.oauth).toEqual({
			clientId: 'profile-client',
			proxyUrl: 'https://profile.example.org/exchange',
			attachmentUrl: 'https://files.example.org/attachments'
		});
	});

	it('derives source and content URLs independently for a separate site repository', () => {
		const config = mergeConfig({ repo: { owner: 'example-org', name: 'main-project' } });
		const urls = resolveForumUrls(config, 'another-org/community-ui', '/default.svg');
		expect(urls.siteSourceUrl).toBe('https://github.com/another-org/community-ui');
		expect(urls.projectHomeUrl).toBe('https://github.com/example-org/main-project');
		expect(urls.githubForumUrl).toBe(`${urls.projectHomeUrl}/discussions`);
		expect(urls.siteLogoUrl).toBe('/default.svg');
		expect(urls.heroImageUrl).toBe('');
	});

	it('falls back safely for malformed or credential-bearing external URLs', () => {
		const config = mergeConfig({
			repo: { owner: 'example-org', name: 'main-project', discussionBoardUrl: 'not an absolute URL' },
			site: {
				homeUrl: 'https://user@example.org/',
				logoUrl: 'https://:password@example.org/logo.svg',
				heroImageUrl: 'javascript:alert(1)',
				sourceUrl: 'http://localhost:5173/source'
			}
		});
		const urls = resolveForumUrls(config, 'another-org/community-ui', '/default.svg');
		expect(urls.projectHomeUrl).toBe('https://github.com/example-org/main-project');
		expect(urls.siteLogoUrl).toBe('/default.svg');
		expect(urls.heroImageUrl).toBe('');
		expect(urls.githubForumUrl).toBe(urls.githubRepositoryDiscussionsUrl);
		expect(urls.siteSourceUrl).toBe('http://localhost:5173/source');
	});
});
