import { fetchArchiveIndex, fetchArchiveMeta, fetchDiscussionNavigation } from './archive/client';
import { swr } from './cache';
import { forumConfig } from './config';
import type { DiscussionSection } from './config/schema';
import { isDeletedDiscussion } from './discussion-deletions';
import { applyDiscussionEdit } from './discussion-edits';
import { getOverview } from './github/api';
import { auth } from './github/auth.svelte';
import type {
	Category,
	DiscussionListItem,
	DiscussionPage,
	RepositoryPermission
} from './github/types';
import { repOf, requiredRep, type RepLedger } from './rep/engine';
import { fetchLedger } from './rep/ledger';
import { orderCategories } from './sections';

/** Small cross-component UI state */
export const ui = $state({
	signInOpen: false,
	signInReturnTo: null as string | null,
	categories: [] as Category[],
	sections: [] as DiscussionSection[],
	categoriesLoaded: false,
	archivedAt: null as string | null,
	archiveError: false,
	viewerPermission: 'READ' as RepositoryPermission,
	viewerPermissionAccount: null as string | null,
	/** First page of the all-topics feed, shared by layout bootstrap and home */
	home: null as DiscussionPage | null,
	/** Discussions pinned on github.com, shown above regular lists */
	pinned: [] as DiscussionListItem[],
	/** Actions-maintained rep ledger (null until loaded / when unavailable) */
	repLedger: null as RepLedger | null,
	repLoaded: false,
	/**
	 * The overview was booted from the read-only archive (signed-out visitor).
	 * Signing in re-runs the bootstrap against the live API.
	 */
	bootedFromArchive: false
});

/**
 * Read-only archive mode: the visitor is signed out and the forum has a
 * cold-store archive to serve instead of the (auth-only) GitHub API.
 */
export function archiveMode(): boolean {
	return forumConfig.archive.enabled && !auth.signedIn;
}

/** Config include/exclude filtering, mirroring the API bootstrap */
function visibleSlug(slug: string): boolean {
	const { include, exclude } = forumConfig.content.topics;
	return (include.length === 0 || include.includes(slug)) && !exclude.includes(slug);
}

function keepDiscussion(post: DiscussionListItem): boolean {
	return !isDeletedDiscussion(post.number);
}

function withoutDeleted(page: DiscussionPage): DiscussionPage {
	const nodes = page.nodes.filter(keepDiscussion);
	if (nodes.length === page.nodes.length) return page;
	return { ...page, nodes, totalCount: Math.max(nodes.length, page.totalCount - (page.nodes.length - nodes.length)) };
}

/** Remove confirmed deletions immediately, including any locally pinned copy. */
export function removeDeletedDiscussionsFromOverview(): void {
	if (ui.home) ui.home = withoutDeleted(ui.home);
	ui.pinned = ui.pinned.filter(keepDiscussion);
}

/** Refresh the visible copies of a discussion as soon as GitHub accepts an edit. */
export function refreshEditedDiscussionInOverview(number: number): void {
	const apply = (post: DiscussionListItem) => post.number === number ? applyDiscussionEdit(post) : post;
	if (ui.home) ui.home = { ...ui.home, nodes: ui.home.nodes.map(apply) };
	ui.pinned = ui.pinned.map(apply);
}

/**
 * Boot the forum in one GraphQL round-trip: categories, viewer permission and
 * the home feed. Safe to call repeatedly — the layout and the home page both
 * call it, sharing a single in-flight request; later calls revalidate.
 *
 * Signed-out visitors with the archive enabled boot from the archived
 * snapshot instead — same shapes, no auth, read-only.
 */
export async function loadOverview() {
	const readOnly = archiveMode();
	const account = auth.viewer?.login ?? null;
	const isCurrent = () => readOnly === archiveMode() && account === (auth.viewer?.login ?? null);
	ui.archiveError = false;
	if (readOnly) {
		const [meta, index] = await Promise.all([fetchArchiveMeta(), fetchArchiveIndex()]);
		if (!isCurrent()) return;
		if (!meta || !index) {
			ui.archiveError = true;
			return;
		}
		const navigation = await fetchDiscussionNavigation(meta);
		if (!isCurrent()) return;
		ui.archivedAt = meta.archivedAt;
		ui.categories = orderCategories(meta.categories.filter((c) => visibleSlug(c.slug)), navigation?.categorySlugs ?? []);
		ui.sections = navigation?.sections ?? [];
		ui.viewerPermission = 'READ';
		ui.viewerPermissionAccount = null;
		const nodes = index.discussions.filter((d) => visibleSlug(d.category.slug) && keepDiscussion(d));
		ui.home = {
			totalCount: nodes.length,
			pageInfo: { endCursor: null, hasNextPage: false },
			nodes
		};
		ui.pinned = meta.pinned.filter((d) => visibleSlug(d.category.slug) && keepDiscussion(d));
		ui.categoriesLoaded = true;
		ui.bootedFromArchive = true;
		return;
	}
	const revalidate = ui.categoriesLoaded && !ui.bootedFromArchive;
	const [archive, meta] = forumConfig.archive.enabled
		? await Promise.all([fetchArchiveIndex(), fetchArchiveMeta()])
		: [null, null];
	if (!isCurrent()) return;
	const navigation = await fetchDiscussionNavigation(meta);
	if (!isCurrent()) return;
	try {
		await swr('overview', () => getOverview({ fresh: revalidate }), (data) => {
			if (!isCurrent()) return;
			ui.categories = orderCategories(data.categories, navigation?.categorySlugs ?? []);
			ui.sections = navigation?.sections ?? [];
			ui.viewerPermission = data.viewerPermission;
			ui.viewerPermissionAccount = account;
			ui.archivedAt = archive?.archivedAt ?? null;
			const live = withoutDeleted(data.discussions);
			if (archive) {
				const recent = live.nodes;
				const included = new Set(recent.map((post) => post.id));
				const nodes = [
					...recent,
					...archive.discussions.filter((post) => !included.has(post.id) && visibleSlug(post.category.slug) && keepDiscussion(post))
				];
				ui.home = { ...live, totalCount: Math.max(live.totalCount, nodes.length), nodes: nodes.map(applyDiscussionEdit) };
			} else {
				ui.home = { ...live, nodes: live.nodes.map(applyDiscussionEdit) };
			}
			ui.pinned = data.pinned.filter(keepDiscussion).map(applyDiscussionEdit);
			ui.categoriesLoaded = true;
			ui.bootedFromArchive = false;
		});
	} catch {
		if (isCurrent()) ui.archiveError = true;
	}
}

export function canManageDiscussionPins(): boolean {
	return auth.signedIn && ui.viewerPermissionAccount === auth.viewer?.login && ui.viewerPermission !== 'READ';
}

let pendingPinManagementAccount: string | undefined;

export function rememberPinManagementVisit(): void {
	pendingPinManagementAccount = auth.viewer?.login;
}

/** GitHub changes the pin in another tab. Refresh when the moderator returns. */
export async function refreshAfterPinManagementVisit(): Promise<void> {
	const account = pendingPinManagementAccount;
	pendingPinManagementAccount = undefined;
	if (!account || !auth.signedIn || account !== auth.viewer?.login) return;
	await loadOverview();
}

export function isAdmin(login: string | undefined | null): boolean {
	return !!login && forumConfig.admins.logins.includes(login);
}

/** Custom badge labels held by this user (config `badges`) */
export function badgesFor(login: string): string[] {
	return Object.entries(forumConfig.badges)
		.filter(([, logins]) => logins.includes(login))
		.map(([label]) => label);
}

/** Whether the signed-in user has push access to the forum repository */
export function isMaintainer(): boolean {
	return ['WRITE', 'MAINTAIN', 'ADMIN'].includes(ui.viewerPermission);
}

/** Load the rep ledger once per session (no-op when the feature is off). */
export async function loadRep(): Promise<void> {
	if (!forumConfig.rep.enabled || ui.repLoaded) return;
	ui.repLoaded = true;
	ui.repLedger = await fetchLedger();
}

/**
 * A user's rep for display; null only when the feature is off. Before the
 * ledger loads (or exists) everyone reads 0, so rep is visible immediately
 * after enabling the feature.
 */
export function repFor(login: string | null | undefined): number | null {
	if (!forumConfig.rep.enabled) return null;
	return repOf(ui.repLedger, login);
}

/** Minimum rep required to post in a topic (0 = ungated) */
export function repRequirement(slug: string): number {
	return requiredRep(forumConfig.rep, slug);
}

/** Whether the signed-in user bypasses rep gates (maintainer/config admin) */
function repExempt(): boolean {
	return (
		(forumConfig.rep.exemptMaintainers && isMaintainer()) || isAdmin(auth.viewer?.login)
	);
}

/**
 * Whether the signed-in user may create a discussion in this category.
 * Restricted (announcement-format) categories require maintainer access;
 * GitHub enforces the same rule server-side. Rep-gated topics additionally
 * require the configured minimum rep — enforced reactively by the rep
 * workflow, so this gate fails open while the ledger hasn't loaded.
 */
export function canPostIn(category: Pick<Category, 'slug'>): boolean {
	if (forumConfig.content.topics.restricted.includes(category.slug) && !isMaintainer()) {
		return false;
	}
	const need = repRequirement(category.slug);
	if (need > 0 && !repExempt() && ui.repLedger) {
		return repOf(ui.repLedger, auth.viewer?.login) >= need;
	}
	return true;
}

/** Categories the signed-in user may post in */
export function postableCategories(): Category[] {
	return ui.categories.filter(canPostIn);
}

export function toggleTheme() {
	const dark = document.documentElement.classList.toggle('dark');
	localStorage.setItem('dk:theme', dark ? 'dark' : 'light');
}
