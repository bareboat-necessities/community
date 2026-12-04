/**
 * Read access to the cold-store archive the data-sync workflow maintains on
 * the data branch. Served raw off GitHub's CDN with `Access-Control-Allow-
 * Origin: *`, so signed-out visitors can browse the forum read-only without
 * touching the (auth-only) GitHub API. Public repositories only; ~5 min CDN
 * cache lag is the accepted freshness trade.
 *
 * Every fetcher returns null on any failure — the caller decides whether that
 * means "show sign-in" or "not yet archived".
 */
import { forumConfig } from '$lib/config';
import type { DiscussionSection } from '$lib/config/schema';
import { isDeletedComment, isDeletedDiscussion } from '$lib/discussion-deletions';
import type { Category, Discussion, DiscussionListItem, SearchResult } from '$lib/github/types';
import { managedForum } from '$lib/managed';
import type { DiscussionNavigation } from '$lib/sections';

export interface ArchiveMeta {
	archivedAt: string;
	categories: Category[];
	pinned: DiscussionListItem[];
	navigation?: DiscussionNavigation;
	/** Older archive exporters record the groups directly. */
	sections?: DiscussionSection[];
}

export interface ArchiveIndex {
	archivedAt: string;
	discussions: DiscussionListItem[];
}

interface CommentIndex {
	archivedAt: string;
	comments: Record<number, { id: string; text: string }[]>;
}

export interface ArchivedSearchResult extends SearchResult {
	commentIds?: Record<number, string>;
	commentsUnavailable?: boolean;
}

/** Per-user rep file (`profiles/<login>/rep.json`) */
export interface ProfileRep {
	rep: number;
	updatedAt: string;
	/** Raw action counts (uncapped) — doubles as post/comment counters */
	breakdown: { post: number; comment: number; answerAccepted: number };
}

function rawUrl(path: string, branch: string): string {
	const { owner, name } = forumConfig.repo;
	return `https://raw.githubusercontent.com/${owner}/${name}/${branch}/${path}`;
}

async function fetchJson<T>(path: string, branch = forumConfig.archive.dataBranch): Promise<T | null> {
	try {
		const res = await fetch(rawUrl(path, branch), { cache: 'no-cache' });
		if (!res.ok) return null;
		return (await res.json()) as T;
	} catch {
		return null;
	}
}

export function fetchArchiveMeta(): Promise<ArchiveMeta | null> {
	return fetchJson<ArchiveMeta>('meta.json');
}

/** Prefer the archive's newer metadata and fall back to the site build's public navigation. */
export async function fetchDiscussionNavigation(meta: ArchiveMeta | null): Promise<DiscussionNavigation | null> {
	if (meta?.navigation) return meta.navigation;
	if (meta?.sections) return { sections: meta.sections, categorySlugs: [] };
	try {
		const res = await fetch(`${managedForum?.basePath ?? __GF_BASE_PATH__}/discussion-navigation.json`, { cache: 'no-cache' });
		if (!res.ok) return null;
		return (await res.json()) as DiscussionNavigation | null;
	} catch {
		return null;
	}
}

let pendingIndex: Promise<ArchiveIndex | null> | undefined;

export function fetchArchiveIndex(): Promise<ArchiveIndex | null> {
	pendingIndex ??= fetchJson<ArchiveIndex>('posts/index.json').finally(() => {
		pendingIndex = undefined;
	});
	return pendingIndex;
}

let commentIndex: Promise<CommentIndex | null> | undefined;

function fetchCommentIndex(): Promise<CommentIndex | null> {
	commentIndex ??= fetchJson<CommentIndex>('posts/comment-index.json').then((index) => {
		if (!index) commentIndex = undefined;
		return index;
	});
	return commentIndex;
}

function normalizeSearchText(text: string): string {
	return text
		.normalize('NFKD')
		.toLowerCase()
		.replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
		.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
		.trim();
}

function matchText(text: string) {
	const compact = text.replaceAll(' ', '');
	return (term: string) => text.includes(term) || (term.length >= 4 && compact.includes(term));
}

export async function searchArchivedDiscussions(
	query: string,
	discussions?: readonly DiscussionListItem[]
): Promise<ArchivedSearchResult> {
	const phrase = normalizeSearchText(query);
	if (!phrase) return { discussionCount: 0, nodes: [] };

	const [posts, replies] = await Promise.all([
		discussions ?? fetchArchiveIndex().then((index) => index?.discussions),
		fetchCommentIndex()
	]);
	if (!posts) throw new Error('The discussion archive could not be loaded. Please try again.');

	const { include, exclude } = forumConfig.content.topics;
	const terms = [...new Set(phrase.split(' '))];
	const compactPhrase = phrase.replaceAll(' ', '');
	const matches = [];
	const commentIds: Record<number, string> = {};
	for (const discussion of posts) {
		if (isDeletedDiscussion(discussion.number)) continue;
		const { slug } = discussion.category;
		if (exclude.includes(slug) || (include.length > 0 && !include.includes(slug))) continue;

		const title = normalizeSearchText(discussion.title);
		const body = normalizeSearchText(
			(discussion.body ?? '')
				.replace(/<!--[\s\S]*?-->/g, '')
				.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
		);
		const compactTitle = title.replaceAll(' ', '');
		const inTitle = matchText(title);
		const inBody = matchText(body);
		if (!terms.every((term) => inTitle(term) || inBody(term))) {
			const comment = replies?.comments[discussion.number]?.find(({ id, text }) => {
				if (isDeletedComment(id)) return false;
				const inComment = matchText(normalizeSearchText(text));
				return terms.every((term) => inTitle(term) || inBody(term) || inComment(term));
			});
			if (comment) {
				commentIds[discussion.number] = comment.id;
				matches.push({ discussion, score: -1 });
			}
			continue;
		}

		let score = terms.filter(inTitle).length;
		if (title.includes(phrase) || (compactPhrase.length >= 4 && compactTitle.includes(compactPhrase))) {
			score += terms.length + 1;
		}
		if (compactTitle === compactPhrase) score += 1;
		matches.push({ discussion, score });
	}
	const nodes = matches
		.sort((a, b) => b.score - a.score || b.discussion.number - a.discussion.number)
		.map(({ discussion }) => discussion);
	return { discussionCount: nodes.length, nodes, commentIds, commentsUnavailable: !replies };
}

export function fetchArchivedDiscussion(number: number): Promise<Discussion | null> {
	return fetchJson<Discussion>(`posts/${number}/content.json`);
}

export function fetchProfileRep(login: string): Promise<ProfileRep | null> {
	return fetchJson<ProfileRep>(`profiles/${login.toLowerCase()}/rep.json`, forumConfig.rep.dataBranch);
}
