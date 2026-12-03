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
import type { Category, Discussion, DiscussionListItem, SearchResult } from '$lib/github/types';
import { excerpt } from '$lib/utils';

export interface ArchiveMeta {
	archivedAt: string;
	categories: Category[];
	pinned: DiscussionListItem[];
}

export interface ArchiveIndex {
	archivedAt: string;
	discussions: DiscussionListItem[];
}

/** Per-user rep file (`profiles/<login>/rep.json`) */
export interface ProfileRep {
	rep: number;
	updatedAt: string;
	/** Raw action counts (uncapped) — doubles as post/comment counters */
	breakdown: { post: number; comment: number; answerAccepted: number };
}

function rawUrl(path: string): string {
	const { owner, name } = forumConfig.repo;
	return `https://raw.githubusercontent.com/${owner}/${name}/${forumConfig.archive.dataBranch}/${path}`;
}

async function fetchJson<T>(path: string): Promise<T | null> {
	try {
		const res = await fetch(rawUrl(path), { cache: 'no-cache' });
		if (!res.ok) return null;
		return (await res.json()) as T;
	} catch {
		return null;
	}
}

export function fetchArchiveMeta(): Promise<ArchiveMeta | null> {
	return fetchJson<ArchiveMeta>('meta.json');
}

export function fetchArchiveIndex(): Promise<ArchiveIndex | null> {
	return fetchJson<ArchiveIndex>('posts/index.json');
}

function normalizeSearchText(text: string): string {
	return text.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ');
}

export async function searchArchivedDiscussions(query: string): Promise<SearchResult> {
	const phrase = normalizeSearchText(query);
	if (!phrase) return { discussionCount: 0, nodes: [] };

	const index = await fetchArchiveIndex();
	if (!index) throw new Error('The discussion archive could not be loaded. Please try again.');

	const { include, exclude } = forumConfig.content.topics;
	const terms = [...new Set(phrase.split(' '))];
	const matches = [];
	for (const discussion of index.discussions) {
		const { slug } = discussion.category;
		if (exclude.includes(slug) || (include.length > 0 && !include.includes(slug))) continue;

		const title = normalizeSearchText(discussion.title);
		const body = normalizeSearchText(excerpt(discussion.body ?? '', Infinity));
		if (!terms.every((term) => title.includes(term) || body.includes(term))) continue;

		// Exact titles and title phrases precede individual word matches.
		let score = terms.filter((term) => title.includes(term)).length;
		if (title.includes(phrase)) score += terms.length + 1;
		if (title === phrase) score += 1;
		matches.push({ discussion, score });
	}
	const nodes = matches
		.sort((a, b) => b.score - a.score || b.discussion.number - a.discussion.number)
		.map(({ discussion }) => discussion);
	return { discussionCount: nodes.length, nodes };
}

export function fetchArchivedDiscussion(number: number): Promise<Discussion | null> {
	return fetchJson<Discussion>(`posts/${number}/content.json`);
}

export function fetchProfileRep(login: string): Promise<ProfileRep | null> {
	return fetchJson<ProfileRep>(`profiles/${login.toLowerCase()}/rep.json`);
}
