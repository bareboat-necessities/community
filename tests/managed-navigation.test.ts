import { encodeXML } from 'entities';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPublicDiscussionNavigation } from '../managed/navigation.js';

type ElementHandler = { getAttribute(name: string): string | null; onEndTag(callback: () => void): void };
type Handlers = { element?(element: ElementHandler): void; text?(chunk: { text: string }): void };

// Drive the same element/start, text, and end callbacks as Workers HTMLRewriter.
// JSDOM decodes entities up front, so re-encode attributes and text for the handlers.
class FixtureRewriter {
	private matches: { selector: string; handlers: Handlers }[] = [];

	on(selector: string, handlers: Handlers) {
		this.matches.push({ selector, handlers });
		return this;
	}

	transform(response: Response) {
		return new Response(new ReadableStream({
			start: async (output) => {
				const document = new DOMParser().parseFromString(await response.text(), 'text/html');
				const visit = (node: Node, ancestors: Handlers[]) => {
					if (node instanceof Text) {
						const text = encodeXML(node.data);
						for (const handler of ancestors) {
							// Native text callbacks can split a single text node into chunks.
							const middle = Math.floor(text.length / 2);
							handler.text?.({ text: text.slice(0, middle) });
							handler.text?.({ text: text.slice(middle) });
						}
						return;
					}
					if (!(node instanceof Element)) return;
					const closing: (() => void)[] = [];
					const current = this.matches.filter(({ selector }) => node.matches(selector)).map(({ handlers }) => handlers);
					for (const handler of current) handler.element?.({
						getAttribute(name) {
							const value = node.getAttribute(name);
							return value === null ? null : encodeXML(value);
						},
						onEndTag: (callback) => { closing.push(callback); }
					});
					for (const child of node.childNodes) visit(child, [...ancestors, ...current]);
					for (const callback of closing) callback();
				};
				visit(document.documentElement, []);
				output.close();
			}
		}));
	}
}

const source = { owner: 'pilot-org', repo: 'some-project' };
const name = `${source.owner}/${source.repo}`;
const repoBoard = `/${name}/discussions`;
const orgBoard = `/orgs/${source.owner}/discussions`;
const sectionEvent = '{&quot;category&quot;:&quot;discussion_section&quot;}';
const category = (path: string, slug: string) => `<li><a href="${path}/categories/${slug}">Label</a></li>`;

function board(path = repoBoard, repository = name, nameHTML = 'Support &amp; <strong>guides &copy;</strong>') {
	return `<head><meta name="octolytics-dimension-repository_nwo" content="${repository}"></head>
	<body><nav aria-label="Categories"><ul>
	<li><a href="${path}">All discussions</a></li>${category(path, 'announcements')}
	<li data-analytics-event="${sectionEvent}"><button><span class="ActionList-item-label">${nameHTML}</span></button>
	<ul>${category(path, 'q-a')}${category(path, 'caf%C3%A9')}</ul></li></ul></nav></body>`;
}

const html = (body: string, headers = {}) => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8', ...headers } });
const redirect = (location: string) => new Response(null, { status: 302, headers: { Location: location } });
const expected = {
	sections: [{ name: 'Support & guides ©', categorySlugs: ['q-a', 'café'] }],
	categorySlugs: ['announcements', 'q-a', 'café']
};

describe('managed public discussion navigation', () => {
	const fetchMock = vi.fn<typeof fetch>();

	beforeEach(() => {
		fetchMock.mockReset();
		vi.stubGlobal('fetch', fetchMock);
		vi.stubGlobal('HTMLRewriter', FixtureRewriter);
	});
	afterEach(() => vi.unstubAllGlobals());

	it('keeps public category order and decodes section labels and path slugs', async () => {
		fetchMock.mockResolvedValueOnce(html(board()));
		await expect(getPublicDiscussionNavigation(source)).resolves.toEqual(expected);
		expect(fetchMock).toHaveBeenCalledWith(new URL(repoBoard, 'https://github.com'), expect.objectContaining({
			redirect: 'manual', headers: { Accept: 'text/html', 'Accept-Language': 'en' }
		}));
	});

	it('preserves categories with no sections', async () => {
		fetchMock.mockResolvedValueOnce(html(`<meta name="octolytics-dimension-repository_nwo" content="${name}">
			<nav aria-label="Categories"><ul><li><a href="${repoBoard}">All</a></li>${category(repoBoard, 'general')}</ul></nav>`));
		await expect(getPublicDiscussionNavigation(source)).resolves.toEqual({ sections: [], categorySlugs: ['general'] });
	});

	it('follows one GitHub redirect to the independently verified organization board', async () => {
		fetchMock.mockResolvedValueOnce(redirect(orgBoard)).mockResolvedValueOnce(html(board(orgBoard, name.toUpperCase())));
		await expect(getPublicDiscussionNavigation(source)).resolves.toEqual(expected);
		expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
			`https://github.com${repoBoard}`, `https://github.com${orgBoard}`
		]);
	});

	it('discards organization metadata mapped to a different source repository', async () => {
		fetchMock.mockResolvedValueOnce(redirect(orgBoard)).mockResolvedValueOnce(html(board(orgBoard, `${source.owner}/other`)));
		await expect(getPublicDiscussionNavigation(source)).resolves.toBeNull();
	});

	it.each([
		'https://elsewhere.example/orgs/pilot-org/discussions', '/orgs/other/discussions', '/pilot-org/another-project/discussions'
	])('does not follow the unexpected redirect %s', async (location) => {
		fetchMock.mockResolvedValueOnce(redirect(location));
		await expect(getPublicDiscussionNavigation(source)).resolves.toBeNull();
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it.each([
		board().replace('All discussions</a>', '</a>').replace(`href="${repoBoard}"`, 'href=""'),
		board().replace('caf%C3%A9', 'q-a'),
		board().replace('caf%C3%A9', 'two%2Fparts'),
		board(repoBoard, name, '\u202eHidden override'),
		board(repoBoard, name, 'x'.repeat(257)),
		board().replace('<body>', `<meta name="octolytics-dimension-repository_nwo" content="pilot-org/other"><body>`),
		board().replace('</nav>', '</nav><nav aria-label="Categories"></nav>')
	])('returns no metadata for invalid category markup', async (markup) => {
		fetchMock.mockResolvedValueOnce(html(markup));
		await expect(getPublicDiscussionNavigation(source)).resolves.toBeNull();
	});

	it('rejects invalid repository names without making a request', async () => {
		await expect(getPublicDiscussionNavigation({ owner: 'evil.test', repo: 'project' })).resolves.toBeNull();
		await expect(getPublicDiscussionNavigation({ owner: 'pilot-org', repo: '..' })).resolves.toBeNull();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('handles unavailable boards and bounds both declared and streamed bodies', async () => {
		fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
		await expect(getPublicDiscussionNavigation(source)).resolves.toBeNull();
		fetchMock.mockRejectedValueOnce(new Error('offline'));
		await expect(getPublicDiscussionNavigation(source)).resolves.toBeNull();
		fetchMock.mockResolvedValueOnce(html(board(), { 'Content-Length': String(9 * 1024 * 1024) }));
		await expect(getPublicDiscussionNavigation(source)).resolves.toBeNull();
		const cancel = vi.fn();
		const stream = new ReadableStream({
			pull(controller) { controller.enqueue(new Uint8Array(9 * 1024 * 1024)); },
			cancel
		});
		fetchMock.mockResolvedValueOnce(new Response(stream, { headers: { 'Content-Type': 'text/html' } }));
		await expect(getPublicDiscussionNavigation(source)).resolves.toBeNull();
		expect(cancel).toHaveBeenCalledOnce();
	});
});
