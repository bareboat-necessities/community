// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadDiscussionNavigation } from '../templates/archive/.github/scripts/discussion-navigation.mjs';

const repository = 'sample-org/source';
const repositoryBoard = '/sample-org/source/discussions';
const organizationBoard = '/orgs/sample-org/discussions';

function githubBoard(board: string, source = repository, grouped = true) {
	const category = (slug: string) => `<li><a href="${board}/categories/${slug}">${slug}</a></li>`;
	const labels = `${category('help')}${category('actual-category-slug')}`;
	const groupedCategories = `<li data-analytics-event='{"category":"discussion_section"}'>
		<button><span class="ActionList-item-label">Support &amp; <strong>learning</strong></span></button>
		<ul>${labels}</ul>
	</li>`;
	return new Response(`<html><head><meta name="octolytics-dimension-repository_nwo" content="${source}"></head>
		<body><nav aria-label="Categories"><ul>
		<li><a href="${board}">All discussions</a></li>${category('outside-section')}
		${grouped ? groupedCategories : labels}</ul></nav></body></html>`);
}

function mockGithub() {
	const fetch = vi.fn<typeof globalThis.fetch>();
	vi.stubGlobal('fetch', fetch);
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	return fetch;
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('GitHub discussion navigation discovery', () => {
	it('preserves ungrouped order, section order, decoded labels and canonical category slugs', async () => {
		const fetch = mockGithub().mockResolvedValue(githubBoard(repositoryBoard));
		await expect(loadDiscussionNavigation({ repository })).resolves.toEqual({
			sections: [{ name: 'Support & learning', categorySlugs: ['help', 'actual-category-slug'] }],
			categorySlugs: ['outside-section', 'help', 'actual-category-slug']
		});
		expect(fetch).toHaveBeenCalledWith(`https://github.com${repositoryBoard}`, expect.objectContaining({
			headers: { Accept: 'text/html', 'Accept-Language': 'en' }, redirect: 'manual'
		}));
	});

	it('follows the source repository redirect to the verified organization board automatically', async () => {
		const fetch = mockGithub()
			.mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: organizationBoard } }))
			.mockResolvedValueOnce(githubBoard(organizationBoard));
		await expect(loadDiscussionNavigation({ repository })).resolves.toMatchObject({
			sections: [{ name: 'Support & learning', categorySlugs: ['help', 'actual-category-slug'] }]
		});
		expect(fetch.mock.calls.map(([url]) => url)).toEqual([
			`https://github.com${repositoryBoard}`, `https://github.com${organizationBoard}`
		]);
	});

	it('rejects an organization board mapped to another repository and tries the canonical board', async () => {
		const fetch = mockGithub()
			.mockResolvedValueOnce(githubBoard(organizationBoard, 'sample-org/different-source'))
			.mockResolvedValueOnce(githubBoard(repositoryBoard, repository, false));
		await expect(loadDiscussionNavigation({ repository, discussionBoardUrl: `https://github.com${organizationBoard}` })).resolves.toEqual({
			sections: [], categorySlugs: ['outside-section', 'help', 'actual-category-slug']
		});
		expect(fetch.mock.calls.map(([url]) => url)).toEqual([
			`https://github.com${organizationBoard}`, `https://github.com${repositoryBoard}`
		]);
	});

	it('does not follow custom discussions URLs or accept a partial category set', async () => {
		const fetch = mockGithub().mockResolvedValue(githubBoard(repositoryBoard));
		await expect(loadDiscussionNavigation({
			repository,
			discussionBoardUrl: 'https://elsewhere.example/orgs/sample-org/discussions',
			categorySlugs: ['help']
		})).resolves.toBeNull();
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(fetch.mock.calls[0][0]).toBe(`https://github.com${repositoryBoard}`);
	});

	it('produces no metadata when discovery is inaccessible or no source is configured', async () => {
		const fetch = mockGithub().mockResolvedValue(new Response(null, { status: 404 }));
		await expect(loadDiscussionNavigation({ repository })).resolves.toBeNull();
		await expect(loadDiscussionNavigation({ repository: '/' })).resolves.toBeNull();
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('does not follow redirects outside the configured GitHub boards', async () => {
		const fetch = mockGithub().mockResolvedValue(new Response(null, {
			status: 302, headers: { Location: 'https://elsewhere.example/orgs/sample-org/discussions' }
		}));
		await expect(loadDiscussionNavigation({ repository })).resolves.toBeNull();
		expect(fetch).toHaveBeenCalledTimes(1);
	});
});
