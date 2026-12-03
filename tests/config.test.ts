import { describe, expect, it } from 'vitest';
import { configIncomplete, forumConfig, githubNewDiscussionUrl, themeCss } from '$lib/config';

// Exercises the real resolution pipeline: root forum.config.ts merged over
// defaults, repo fallback applied, theme compiled.
describe('resolved config', () => {
	it('merges the root forum.config.ts over defaults', () => {
		expect(forumConfig.repo.owner).toBe('bareboat-necessities');
		expect(forumConfig.repo.name).toBe('lysmarine_gen');
		expect(forumConfig.site.name).toBe('Bareboat Necessities Community');
		expect(forumConfig.content.articles.marker).toBe('<!-- dk:article -->');
	});

	it('configures the public archive with no local sign-in', () => {
		expect(configIncomplete).toBe(false);
		expect(forumConfig.archive).toEqual({ enabled: true, dataBranch: 'discussion-archive' });
		expect(forumConfig.auth.allowToken).toBe(false);
		expect(forumConfig.auth.oauth).toEqual({ clientId: '', proxyUrl: '', attachmentUrl: '' });
	});

	it('compiles both theme overrides', () => {
		expect(themeCss).toContain(':root{--fd-background:');
		expect(themeCss).toContain('.dark{--fd-background:');
	});

	it('opens the GitHub category chooser or preselects a known category', () => {
		const expected = 'https://github.com/bareboat-necessities/lysmarine_gen/discussions/new';
		expect(githubNewDiscussionUrl()).toBe(`${expected}/choose`);
		expect(githubNewDiscussionUrl('general')).toBe(`${expected}?category=general`);
		expect(githubNewDiscussionUrl('q-a')).toBe(`${expected}?category=q-a`);
		expect(githubNewDiscussionUrl('polls')).toBe(`${expected}?category=polls`);
	});
});
