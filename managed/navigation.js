import { decodeHTMLAttribute, decodeHTMLStrict } from 'entities';

const GITHUB_ORIGIN = 'https://github.com';
const MAX_HTML_BYTES = 8 * 1024 * 1024;
const MAX_LABEL_LENGTH = 256;
const MAX_MENU_ITEMS = 200;

/** @typedef {{name: string, categorySlugs: string[]}} Section */
/** @typedef {{sections: Section[], categorySlugs: string[]}} Navigation */
/** @typedef {{getAttribute(name: string): string | null, onEndTag(handler: () => void): void}} RewriterElement */
/** @typedef {{element?: (element: RewriterElement) => void, text?: (chunk: {text: string}) => void}} RewriterHandlers */
/** @typedef {{on(selector: string, handlers: RewriterHandlers): Rewriter, transform(response: Response): Response}} Rewriter */

/** @param {Response} response */
function limitHTML(response) {
	const body = response.body;
	if (!body || Number(response.headers.get('Content-Length')) > MAX_HTML_BYTES ||
		!/^text\/html(?:\s*;|$)/i.test(response.headers.get('Content-Type') ?? '')) {
		return null;
	}
	const source = body.getReader();
	let bytes = 0;
	return new Response(new ReadableStream({
		async pull(controller) {
			const { value, done } = await source.read();
			if (done) {
				controller.close();
				return;
			}
			bytes += value.byteLength;
			if (bytes > MAX_HTML_BYTES) {
				const error = new Error('The GitHub board exceeded the HTML size limit.');
				controller.error(error);
				await source.cancel(error);
				return;
			}
			controller.enqueue(value);
		},
		cancel: (reason) => source.cancel(reason)
	}), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

/** @param {URL} url */
function githubPath(url) {
	return url.origin === GITHUB_ORIGIN && !url.username && !url.password
		? url.pathname.replace(/\/$/, '') : '';
}

/** @param {RewriterElement} element @param {string} name */
function attribute(element, name) {
	return decodeHTMLAttribute(element.getAttribute(name) ?? '');
}

/** @param {string} text */
function sectionName(text) {
	return decodeHTMLStrict(text).replace(/\s+/gu, ' ').trim();
}

/** @param {Response} response @param {URL} board @param {string} repository @returns {Promise<Navigation | null>} */
async function readNavigation(response, board, repository) {
	const runtime = /** @type {{HTMLRewriter?: new () => Rewriter}} */ (/** @type {unknown} */ (globalThis));
	if (!runtime.HTMLRewriter) return null;
	const input = limitHTML(response);
	if (!input) return null;
	const boardPath = githubPath(board).toLowerCase();
	const categoriesPath = `${boardPath}/categories/`;
	const categoryNav = 'nav[aria-label="Categories"]';
	/** @type {Navigation} */
	const navigation = { sections: [], categorySlugs: [] };
	const seenRepositories = new Set();
	const seenSlugs = new Set();
	let inMenu = false;
	let menuComplete = false;
	let hasAllDiscussions = false;
	let itemDepth = 0;
	let itemCount = 0;
	/** @type {Section | null} */
	let section = null;
	let readingName = false;
	let nameText = '';
	const unexpected = () => new Error('GitHub returned an unexpected category menu.');
	const rewriter = new runtime.HTMLRewriter()
		.on('meta[name="octolytics-dimension-repository_nwo"]', {
			element(element) {
				seenRepositories.add(attribute(element, 'content').toLowerCase());
				if (seenRepositories.size > 1) throw unexpected();
			}
		})
		.on('nav', {
			element(element) {
				if (inMenu) throw unexpected();
				if (attribute(element, 'aria-label') !== 'Categories') return;
				if (menuComplete) throw unexpected();
				inMenu = true;
				element.onEndTag(() => {
					if (itemDepth !== 0 || section || readingName) throw unexpected();
					inMenu = false;
					menuComplete = true;
				});
			}
		})
		.on(`${categoryNav} li`, {
			element(element) {
				if (++itemCount > MAX_MENU_ITEMS) throw unexpected();
				itemDepth++;
				const event = attribute(element, 'data-analytics-event');
				if (event.includes('discussion_section') && JSON.parse(event).category === 'discussion_section') {
					if (itemDepth !== 1) throw unexpected();
					section = { name: '', categorySlugs: [] };
				} else if (attribute(element, 'class').split(/\s+/).includes('ActionList-item--hasSubItem')) {
					throw unexpected();
				}
				element.onEndTag(() => {
					if (itemDepth === 1 && section) {
						if (!section.name || readingName) throw unexpected();
						navigation.sections.push(section);
						section = null;
					}
					itemDepth--;
				});
			}
		})
		.on(`${categoryNav} span.ActionList-item-label`, {
			element(element) {
				if (itemDepth !== 1 || !section) return;
				if (readingName || section.name) throw unexpected();
				readingName = true;
				nameText = '';
				const currentSection = section;
				element.onEndTag(() => {
					const label = sectionName(nameText);
					// Keep names plain text and exclude control or direction overrides.
					if (!label || label.length > MAX_LABEL_LENGTH || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(label)) throw unexpected();
					currentSection.name = label;
					readingName = false;
				});
			},
			text(chunk) {
				if (!readingName) return;
				nameText += chunk.text;
				if (nameText.length > 16 * MAX_LABEL_LENGTH) throw unexpected();
			}
		})
		.on(`${categoryNav} a[href]`, {
			element(element) {
				const href = attribute(element, 'href');
				if (!href) return;
				const path = githubPath(new URL(href, board));
				if (path.toLowerCase() === boardPath) hasAllDiscussions = true;
				if (!path.toLowerCase().startsWith(categoriesPath)) return;
				const slug = decodeURIComponent(path.slice(categoriesPath.length));
				if (itemDepth !== (section ? 2 : 1) || !slug || slug.length > MAX_LABEL_LENGTH ||
					/[\s\x00-\x1f\x7f\\/]/u.test(slug) || seenSlugs.has(slug)) throw unexpected();
				seenSlugs.add(slug);
				navigation.categorySlugs.push(slug);
				section?.categorySlugs.push(slug);
			}
		});
	const reader = rewriter.transform(input).body?.getReader();
	if (!reader) return null;
	while (!(await reader.read()).done) { /* Use handlers without retaining rewritten HTML. */ }
	if (!menuComplete || !hasAllDiscussions || !seenRepositories.has(repository)) return null;
	return navigation;
}

/**
 * Discover public GitHub category order and sections without a user or app token.
 * GitHub's board must identify the exact configured repository in page metadata.
 * @param {{owner: string, repo: string}} source
 * @returns {Promise<Navigation | null>}
 */
export async function getPublicDiscussionNavigation({ owner, repo }) {
	if (typeof owner !== 'string' || !/^[a-z\d][a-z\d-]{0,38}$/i.test(owner) ||
		typeof repo !== 'string' || !/^[a-z\d_.-]{1,100}$/i.test(repo) || ['.', '..'].includes(repo)) {
		return null;
	}
	const repository = `${owner}/${repo}`.toLowerCase();
	const repoBoard = new URL(`/${owner}/${repo}/discussions`, GITHUB_ORIGIN);
	const orgBoard = new URL(`/orgs/${owner}/discussions`, GITHUB_ORIGIN);
	const options = /** @type {RequestInit} */ ({
		headers: { Accept: 'text/html', 'Accept-Language': 'en' },
		redirect: 'manual',
		signal: AbortSignal.timeout(10_000)
	});
	try {
		const response = await fetch(repoBoard, options);
		if (response.ok) return await readNavigation(response, repoBoard, repository);
		if (response.status < 300 || response.status >= 400) return null;
		const redirect = response.headers.get('Location');
		if (!redirect || githubPath(new URL(redirect, repoBoard)).toLowerCase() !== githubPath(orgBoard).toLowerCase()) {
			return null;
		}
		const organization = await fetch(orgBoard, options);
		return organization.ok ? await readNavigation(organization, orgBoard, repository) : null;
	} catch {
		return null;
	}
}
