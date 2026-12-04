import { invalidateCache } from '$lib/cache';
import { forumConfig } from '$lib/config';
import { managedForum } from '$lib/managed';
import { auth } from './auth.svelte';
import { collectDiscussionActivity, type DiscussionActivity, type ReplyActivity, type ReplyActivityDiscussion } from './reply-activity';
import { mergeThreadRows, type ThreadPage } from './thread-pages';
import type {
	Actor,
	Category,
	Comment,
	Discussion,
	DiscussionEdit,
	DiscussionListItem,
	DiscussionPage,
	PageInfo,
	ReactionContent,
	Reply,
	RepositoryPermission,
	SearchResult,
	UserProfile,
	Viewer
} from './types';

class GitHubError extends Error {
	constructor(
		message: string,
		public status?: number
	) {
		super(message);
	}
}

async function gql<T>(
	query: string,
	variables: Record<string, unknown> = {},
	opts: {
		/**
		 * Return the partial data when the only errors are NOT_FOUND — used for
		 * queries with optional parts (e.g. a profile README repo that may not
		 * exist), where GitHub nulls the missing field but still reports it.
		 */
		tolerateNotFound?: boolean;
	} = {}
): Promise<T> {
	const token = auth.token;
	if (!token) {
		throw new GitHubError('Sign in to browse the forum — GitHub Discussions requires an API token.', 401);
	}
	const res = await fetch(managedForum ? `${managedForum.basePath}/api/graphql` : 'https://api.github.com/graphql', {
		method: 'POST',
		headers: {
			...(!managedForum ? { Authorization: `Bearer ${token}` } : {}),
			'Content-Type': 'application/json'
		},
		body: JSON.stringify({ query, variables })
	});
	if (res.status === 401) {
		if (auth.token === token) auth.signOut();
		throw new GitHubError('Your GitHub token is no longer valid — please sign in again.', 401);
	}
	if (!res.ok) throw new GitHubError(`GitHub API error (${res.status}).`, res.status);
	const json = await res.json();
	if (auth.token !== token) throw new GitHubError('Your GitHub sign-in changed. Please retry.');
	if (json.errors?.length) {
		const onlyNotFound = json.errors.every(
			(e: { type?: string }) => e.type === 'NOT_FOUND'
		);
		if (!(opts.tolerateNotFound && onlyNotFound && json.data)) {
			throw new GitHubError(json.errors[0].message);
		}
	}
	return json.data as T;
}

const ACTOR = `author { login avatarUrl url }`;
const REACTIONS = `reactionGroups { content viewerHasReacted reactors { totalCount } }`;
// Bodies are only needed in lists for excerpts and article detection — skip
// the (potentially very large) field entirely when neither feature wants it.
const LIST_NEEDS_BODY = forumConfig.content.listExcerpts || forumConfig.content.articles.enabled;
const LIST_ITEM = `
	id number title ${LIST_NEEDS_BODY ? 'body' : ''} createdAt updatedAt lastEditedAt upvoteCount
	${ACTOR}
	category { id name slug emojiHTML }
	comments { totalCount }
`;
const CATEGORY_FIELDS = `id name slug emojiHTML description isAnswerable`;
const DISCUSSIONS_PAGE = `
	totalCount
	pageInfo { endCursor hasNextPage }
	nodes { ${LIST_ITEM} }
`;

/* ------------------------------------------------------------------ */
/* Articles are ordinary discussions tagged with a hidden HTML comment */
/* ------------------------------------------------------------------ */

const { marker } = forumConfig.content.articles;

export function isArticle(body: string | undefined): boolean {
	return forumConfig.content.articles.enabled && !!body && body.startsWith(marker);
}

export function stripMarker(body: string): string {
	return body.startsWith(marker) ? body.slice(marker.length).trimStart() : body;
}

/* ----------------- */
/* Repository lookup */
/* ----------------- */

let repoId: string | null = null;
let overviewPromise: Promise<ForumOverview> | null = null;
let overviewToken: string | null = null;

export interface ForumOverview {
	categories: Category[];
	viewerPermission: RepositoryPermission;
	/** First page of the all-topics feed (the home page) */
	discussions: DiscussionPage;
	/**
	 * Discussions pinned on github.com (maintainers pin via the GitHub UI —
	 * the API only exposes reading them). Shown above the regular list.
	 */
	pinned: DiscussionListItem[];
}

/**
 * Everything the app needs to boot, in a single GraphQL round-trip:
 * categories, the viewer's permission, and the first page of discussions.
 * The session-level promise deduplicates concurrent callers; pass
 * `fresh: true` to force a revalidation.
 */
export function getOverview(opts: { fresh?: boolean } = {}): Promise<ForumOverview> {
	if (!overviewPromise || overviewToken !== auth.token || opts.fresh) {
		overviewToken = auth.token;
		const request = fetchOverview().catch((error) => {
			if (overviewPromise === request) overviewPromise = null;
			throw error;
		});
		overviewPromise = request;
	}
	return overviewPromise;
}

async function fetchOverview(): Promise<ForumOverview> {
	const data = await gql<{
		repository: {
			id: string;
			viewerPermission: RepositoryPermission | null;
			discussionCategories: { nodes: Category[] };
			discussions: DiscussionPage;
			pinnedDiscussions: { nodes: { discussion: DiscussionListItem }[] };
		};
	}>(
		`query ($owner: String!, $repo: String!, $first: Int!) {
			repository(owner: $owner, name: $repo) {
				id
				viewerPermission
				discussionCategories(first: 25) { nodes { ${CATEGORY_FIELDS} } }
				discussions(first: $first, orderBy: { field: ${forumConfig.content.sort}, direction: DESC }) {
					${DISCUSSIONS_PAGE}
				}
				pinnedDiscussions(first: 10) { nodes { discussion { ${LIST_ITEM} } } }
			}
		}`,
		{
			owner: forumConfig.repo.owner,
			repo: forumConfig.repo.name,
			first: forumConfig.content.pageSize
		}
	);
	repoId = data.repository.id;
	const { include, exclude } = forumConfig.content.topics;
	const visible = (slug: string) =>
		(include.length === 0 || include.includes(slug)) && !exclude.includes(slug);
	return {
		categories: data.repository.discussionCategories.nodes.filter((c) => visible(c.slug)),
		viewerPermission: data.repository.viewerPermission ?? 'READ',
		discussions: data.repository.discussions,
		pinned: data.repository.pinnedDiscussions.nodes
			.map((n) => n.discussion)
			.filter((d) => visible(d.category.slug))
	};
}

export async function getCategories(): Promise<Category[]> {
	return (await getOverview()).categories;
}

/** The signed-in user's permission on the forum repository (READ for outsiders). */
export async function getViewerPermission(): Promise<RepositoryPermission> {
	return (await getOverview()).viewerPermission;
}

async function getRepoId(): Promise<string> {
	if (!repoId) await getOverview();
	return repoId!;
}

type ActivityPage<Node> = { pageInfo: PageInfo; nodes: Array<Node | null> };

function nextActivityCursor(pageInfo: PageInfo, cursors: Set<string>): string | undefined {
	if (!pageInfo.hasNextPage) return undefined;
	if (!pageInfo.endCursor || cursors.has(pageInfo.endCursor)) {
		throw new GitHubError('GitHub returned an invalid discussion activity cursor.');
	}
	cursors.add(pageInfo.endCursor);
	return pageInfo.endCursor;
}

type ReplyActivityMessage = ReplyActivityDiscussion['comments']['nodes'][number]['replies']['nodes'][number];
type ReplyActivityComment = ReplyActivityMessage & { id: string; replies: ActivityPage<ReplyActivityMessage> };
type ReplyActivityThread = ReplyActivityMessage & {
	id: string;
	number: number;
	comments: ActivityPage<ReplyActivityComment>;
};
const REPLY_ACTIVITY_MESSAGE = 'author { login } bodyHTML createdAt lastEditedAt';
const REPLY_ACTIVITY_PAGE = 'pageInfo { endCursor hasNextPage }';
const REPLY_ACTIVITY_REPLIES = `${REPLY_ACTIVITY_PAGE} nodes { ${REPLY_ACTIVITY_MESSAGE} isMinimized deletedAt }`;
const REPLY_ACTIVITY_COMMENTS = `${REPLY_ACTIVITY_PAGE}
	nodes {
		id ${REPLY_ACTIVITY_MESSAGE} isMinimized deletedAt
		replies(first: 25) { ${REPLY_ACTIVITY_REPLIES} }
	}`;

async function activityNodes<Node>(
	page: ActivityPage<Node>,
	fetchPage: (after: string) => Promise<ActivityPage<Node> | null>
): Promise<Node[]> {
	const nodes: Node[] = page.nodes.filter((node) => node !== null);
	const cursors = new Set<string>();
	let after = nextActivityCursor(page.pageInfo, cursors);
	while (after) {
		const extra = await fetchPage(after);
		if (!extra) break;
		for (const node of extra.nodes) {
			if (node !== null) nodes.push(node);
		}
		after = nextActivityCursor(extra.pageInfo, cursors);
	}
	return nodes;
}

async function collectThreadActivity(thread: ReplyActivityThread, login: string): Promise<DiscussionActivity> {
	const comments = await activityNodes(thread.comments, async (after) => {
		const data = await gql<{ node: { comments: ActivityPage<ReplyActivityComment> } | null }>(
			`query ($id: ID!, $after: String!) {
				node(id: $id) { ... on Discussion {
					comments(first: 25, after: $after) { ${REPLY_ACTIVITY_COMMENTS} }
				} }
			}`,
			{ id: thread.id, after },
			{ tolerateNotFound: true }
		);
		return data.node?.comments ?? null;
	});
	const complete = [];
	for (const comment of comments) {
		const replies = await activityNodes(comment.replies, async (after) => {
			const data = await gql<{ node: { replies: ActivityPage<ReplyActivityMessage> } | null }>(
				`query ($id: ID!, $after: String!) {
					node(id: $id) { ... on DiscussionComment {
						replies(first: 25, after: $after) { ${REPLY_ACTIVITY_REPLIES} }
					} }
				}`,
				{ id: comment.id, after },
				{ tolerateNotFound: true }
			);
			return data.node?.replies ?? null;
		});
		complete.push({ ...comment, replies: { nodes: replies } });
	}
	return collectDiscussionActivity({ ...thread, comments: { nodes: complete } }, login);
}

/** Read activity newest first, reporting each discussion after loading all its comments and replies. */
export async function getDiscussionActivity(
	login: string,
	onThread?: (number: number, activity: DiscussionActivity) => void
): Promise<{
	participated: number[];
	mentioned: number[];
	replies: Map<number, ReplyActivity>;
}> {
	const user = login.toLowerCase();
	const repo = forumRepoName().toLowerCase();
	const participated = [];
	const mentioned = [];
	const replies = new Map<number, ReplyActivity>();
	const cursors = new Set<string>();
	let after: string | null | undefined = null;

	do {
		const data: {
			viewer: { login: string };
			repository: { nameWithOwner: string; discussions: ActivityPage<ReplyActivityThread> } | null;
		} = await gql(
			`query ($owner: String!, $repo: String!, $after: String) {
				viewer { login }
				repository(owner: $owner, name: $repo) {
					nameWithOwner
					discussions(first: 20, after: $after, orderBy: { field: UPDATED_AT, direction: DESC }) {
						${REPLY_ACTIVITY_PAGE}
						nodes {
							id number ${REPLY_ACTIVITY_MESSAGE}
							comments(first: 25) { ${REPLY_ACTIVITY_COMMENTS} }
						}
					}
				}
			}`,
			{ owner: forumConfig.repo.owner, repo: forumConfig.repo.name, after }
		);
		if (data.viewer.login.toLowerCase() !== user) throw new GitHubError('Your GitHub sign-in changed. Please retry.');
		if (data.repository?.nameWithOwner.toLowerCase() !== repo) throw new GitHubError('GitHub returned a different discussion repository.');

		for (const thread of data.repository.discussions.nodes) {
			if (!thread) continue;
			const activity = await collectThreadActivity(thread, user);
			const { participated: joined, mentioned: addressed, incoming, replied } = activity;
			if (joined) participated.push(thread.number);
			if (addressed) mentioned.push(thread.number);
			if (Number.isFinite(incoming)) replies.set(thread.number, { incoming, replied });
			else replies.delete(thread.number);
			onThread?.(thread.number, activity);
		}
		after = nextActivityCursor(data.repository.discussions.pageInfo, cursors);
	} while (after !== undefined);

	return { participated: [...new Set(participated)], mentioned: [...new Set(mentioned)], replies };
}

/* ----------- */
/* Discussions */
/* ----------- */

export async function listDiscussions(opts: {
	categoryId?: string;
	after?: string | null;
	first?: number;
}): Promise<DiscussionPage> {
	const data = await gql<{ repository: { discussions: DiscussionPage } }>(
		`query ($owner: String!, $repo: String!, $first: Int!, $after: String, $categoryId: ID) {
			repository(owner: $owner, name: $repo) {
				discussions(
					first: $first, after: $after, categoryId: $categoryId,
					orderBy: { field: ${forumConfig.content.sort}, direction: DESC }
				) {
					${DISCUSSIONS_PAGE}
				}
			}
		}`,
		{
			owner: forumConfig.repo.owner,
			repo: forumConfig.repo.name,
			first: opts.first ?? forumConfig.content.pageSize,
			after: opts.after ?? null,
			categoryId: opts.categoryId ?? null
		}
	);
	return data.repository.discussions;
}

const THREAD_REPLY = `id bodyHTML createdAt lastEditedAt isAnswer isMinimized viewerCanDelete deletedAt
	${ACTOR}
	${REACTIONS}`;
const THREAD_PAGE_FIELDS = `totalCount pageInfo { endCursor hasNextPage }`;
const THREAD_REPLY_PAGE = `${THREAD_PAGE_FIELDS} nodes { ${THREAD_REPLY} }`;
const THREAD_COMMENT = `${THREAD_REPLY}
	replies(first: 10) { ${THREAD_REPLY_PAGE} }`;
const THREAD_COMMENT_PAGE = `${THREAD_PAGE_FIELDS} nodes { ${THREAD_COMMENT} }`;

export async function getDiscussion(number: number): Promise<Discussion> {
	const data = await gql<{ repository: { discussion: Discussion } }>(
		`query ($owner: String!, $repo: String!, $number: Int!) {
			repository(owner: $owner, name: $repo) {
				discussion(number: $number) {
					id number title body bodyHTML url createdAt updatedAt lastEditedAt
					upvoteCount viewerHasUpvoted viewerCanUpdate viewerCanDelete locked
					${ACTOR}
					category { id name slug emojiHTML description isAnswerable }
					${REACTIONS}
					comments(first: 25) { ${THREAD_COMMENT_PAGE} }
				}
			}
		}`,
		{ owner: forumConfig.repo.owner, repo: forumConfig.repo.name, number }
	);
	if (!data.repository.discussion) throw new GitHubError('Discussion not found.', 404);
	return data.repository.discussion;
}

function nextThreadPage<T extends Reply>(page: ThreadPage<T> | undefined, after: string, label: string): ThreadPage<T> {
	if (!page) throw new GitHubError(`This ${label} is no longer available.`, 404);
	if (page.pageInfo.hasNextPage && (!page.pageInfo.endCursor || page.pageInfo.endCursor === after)) {
		throw new GitHubError('GitHub returned an unusable page. Please try again.');
	}
	return page;
}

export async function listDiscussionComments(id: string, after: string): Promise<ThreadPage<Comment>> {
	const data = await gql<{ node: { comments?: ThreadPage<Comment> } | null }>(
		`query ($id: ID!, $after: String!) {
			node(id: $id) { ... on Discussion {
				comments(first: 25, after: $after) { ${THREAD_COMMENT_PAGE} }
			} }
		}`,
		{ id, after }, { tolerateNotFound: true }
	);
	return nextThreadPage(data.node?.comments, after, 'discussion');
}

export async function listDiscussionReplies(id: string, after: string): Promise<ThreadPage<Reply>> {
	const data = await gql<{ node: { replies?: ThreadPage<Reply> } | null }>(
		`query ($id: ID!, $after: String!) {
			node(id: $id) { ... on DiscussionComment {
				replies(first: 25, after: $after) { ${THREAD_REPLY_PAGE} }
			} }
		}`,
		{ id, after }, { tolerateNotFound: true }
	);
	return nextThreadPage(data.node?.replies, after, 'comment');
}

/** Resolve a linked message without walking every intervening comment and reply page. */
export async function getLinkedDiscussionComment(discussionId: string, id: string): Promise<Comment | null> {
	const data = await gql<{ node: (Comment & { discussion: { id: string } | null; replyTo: Comment | null }) | null }>(
		`query ($id: ID!) {
			node(id: $id) { ... on DiscussionComment {
				${THREAD_COMMENT}
				discussion { id }
				replyTo { ${THREAD_COMMENT} }
			} }
		}`,
		{ id }, { tolerateNotFound: true }
	);
	const node = data.node;
	if (node?.discussion?.id !== discussionId) return null;
	const { discussion, replyTo, ...comment } = node;
	if (!replyTo) return comment;
	return {
		...replyTo,
		replies: { ...replyTo.replies, nodes: mergeThreadRows(replyTo.replies.nodes, [comment]) }
	};
}

type ParticipantPost = Pick<Reply, 'author' | 'isMinimized' | 'deletedAt'>;
type ParticipantComment = ParticipantPost & {
	id: string;
	replies: ActivityPage<ParticipantPost>;
};
const PARTICIPANT_FIELDS = `${ACTOR} isMinimized deletedAt`;
const PARTICIPANT_REPLIES = `${REPLY_ACTIVITY_PAGE} nodes { ${PARTICIPANT_FIELDS} }`;

/** Read the authors on pages beyond the comments and replies already loaded in the thread. */
export async function listAdditionalDiscussionParticipants(discussion: Discussion): Promise<Actor[]> {
	const token = auth.token;
	if (!token) return [];

	function fetchPage<T>(query: string, id: string, after: string) {
		if (auth.token !== token) throw new GitHubError('Your GitHub sign-in changed. Please retry.');
		return gql<T>(query, { id, after }, { tolerateNotFound: true });
	}

	const actors = new Map<string, Actor>();
	function include(post: ParticipantPost) {
		if (!post.author || post.isMinimized || post.deletedAt) return;
		actors.set(post.author.login.toLowerCase(), post.author);
	}

	const extraComments = await activityNodes<ParticipantComment>(
		{ nodes: [], pageInfo: discussion.comments.pageInfo },
		async (after) => {
			const data = await fetchPage<{ node: { comments?: ActivityPage<ParticipantComment> } | null }>(
				`query ($id: ID!, $after: String!) {
					node(id: $id) { ... on Discussion {
						comments(first: 100, after: $after) {
							${REPLY_ACTIVITY_PAGE}
							nodes {
								id ${PARTICIPANT_FIELDS}
								replies(first: 100) { ${PARTICIPANT_REPLIES} }
							}
						}
					} }
				}`,
				discussion.id,
				after
			);
			return data.node?.comments ?? null;
		}
	);
	for (const comment of extraComments) {
		include(comment);
		for (const reply of comment.replies.nodes) {
			if (reply) include(reply);
		}
	}
	for (const comment of [...discussion.comments.nodes, ...extraComments]) {
		if (!comment.replies.pageInfo?.hasNextPage) continue;
		const replies = await activityNodes<ParticipantPost>({ nodes: [], pageInfo: comment.replies.pageInfo }, async (after) => {
			const data = await fetchPage<{ node: { replies?: ActivityPage<ParticipantPost> } | null }>(
				`query ($id: ID!, $after: String!) {
					node(id: $id) { ... on DiscussionComment {
						replies(first: 100, after: $after) { ${PARTICIPANT_REPLIES} }
					} }
				}`,
				comment.id,
				after
			);
			return data.node?.replies ?? null;
		});
		for (const reply of replies) include(reply);
	}
	return [...actors.values()];
}

/** Search GitHub username matches for the people picker. */
export async function searchMentionUsers(query: string): Promise<(Actor & { name?: string | null })[]> {
	const login = query.trim().replace(/^@/, '');
	if (!auth.token || !/^[a-z0-9][a-z0-9-]{1,38}$/i.test(login)) return [];

	type User = Actor & { name: string | null };
	const data = await gql<{ search: { nodes: Array<User | Record<string, never> | null> } }>(
		`query ($q: String!) {
			search(query: $q, type: USER, first: 10) {
				nodes { ... on User { login name avatarUrl url } }
			}
		}`,
		{ q: `${login} in:login type:user` }
	);
	return data.search.nodes.filter((node): node is User => Boolean(node?.login));
}

export async function searchDiscussions(term: string): Promise<SearchResult> {
	const q = `repo:${forumConfig.repo.owner}/${forumConfig.repo.name} ${term}`;
	const data = await gql<{ search: SearchResult }>(
		`query ($q: String!) {
			search(query: $q, type: DISCUSSION, first: 25) {
				discussionCount
				nodes { ... on Discussion { ${LIST_ITEM} repository { nameWithOwner } } }
			}
		}`,
		{ q }
	);
	const nodes = data.search.nodes.filter((discussion) => discussion.repository?.nameWithOwner === forumRepoName());
	return {
		discussionCount: nodes.length === data.search.nodes.length ? data.search.discussionCount : nodes.length,
		nodes
	};
}

/* -------------- */
/* User profiles  */
/* -------------- */

const PROFILE_COMMENT = `id bodyText createdAt author { login } discussion { number title repository { nameWithOwner } }`;
// The `repositoryId` scoping on repositoryDiscussions/-Comments is not
// reliably honoured by GitHub's API, and repositoryDiscussionComments has been
// observed returning comments *other users* wrote. Every node therefore also
// carries its repository and author so results are re-checked client-side.
const PROFILE_DISCUSSIONS_PAGE = `
	totalCount
	pageInfo { endCursor hasNextPage }
	nodes { ${LIST_ITEM} repository { nameWithOwner } }
`;

function forumRepoName(): string {
	return `${forumConfig.repo.owner}/${forumConfig.repo.name}`;
}

/**
 * Keep only nodes that are in the forum repository AND authored by the profile
 * user. When nothing was dropped the server-side scoping worked and its
 * totalCount is trusted; otherwise the count degrades to the number of
 * matching nodes actually fetched.
 */
function ownProfileNodes<
	T extends { author: { login: string } | null; repository?: { nameWithOwner: string } }
>(login: string, page: { totalCount: number; nodes: T[] }): { totalCount: number; nodes: T[] } {
	const user = login.toLowerCase();
	const nodes = page.nodes.filter(
		(n) =>
			n.author?.login.toLowerCase() === user &&
			n.repository?.nameWithOwner === forumRepoName()
	);
	return {
		totalCount: nodes.length === page.nodes.length ? page.totalCount : nodes.length,
		nodes
	};
}

/**
 * Everything the profile page needs in one round-trip: the user's identity,
 * their github.com profile README (the README.md of their `login/login` repo,
 * when that repo is public), and their posts and comments scoped to the forum
 * repository.
 */
export async function getUserProfile(login: string): Promise<UserProfile> {
	const repositoryId = await getRepoId();
	const data = await gql<{
		user: {
			login: string;
			name: string | null;
			avatarUrl: string;
			url: string;
			bio: string | null;
			createdAt: string;
			repository: { object: { text: string } | null } | null;
			repositoryDiscussions: DiscussionPage;
			repositoryDiscussionComments: {
				totalCount: number;
				nodes: UserProfile['comments']['nodes'];
			};
		} | null;
	}>(
		`query ($login: String!, $repositoryId: ID!, $first: Int!) {
			user(login: $login) {
				login name avatarUrl url bio createdAt
				repository(name: $login) {
					object(expression: "HEAD:README.md") { ... on Blob { text } }
				}
				repositoryDiscussions(
					first: $first, repositoryId: $repositoryId,
					orderBy: { field: CREATED_AT, direction: DESC }
				) {
					${PROFILE_DISCUSSIONS_PAGE}
				}
				repositoryDiscussionComments(first: 100, repositoryId: $repositoryId) {
					totalCount
					nodes { ${PROFILE_COMMENT} }
				}
			}
		}`,
		{ login, repositoryId, first: forumConfig.content.pageSize },
		// the login/login profile-README repo often doesn't exist — GitHub
		// reports it as a NOT_FOUND error alongside the (complete) profile data
		{ tolerateNotFound: true }
	);
	if (!data.user) throw new GitHubError('User not found.', 404);
	const discussions = ownProfileNodes(data.user.login, data.user.repositoryDiscussions);
	// comments carry their repository on the parent discussion — lift it so
	// they go through the same filter as posts
	const comments = ownProfileNodes(data.user.login, {
		totalCount: data.user.repositoryDiscussionComments.totalCount,
		nodes: data.user.repositoryDiscussionComments.nodes.map((c) => ({
			...c,
			repository: c.discussion.repository
		}))
	});
	return {
		login: data.user.login,
		name: data.user.name,
		avatarUrl: data.user.avatarUrl,
		url: data.user.url,
		bio: data.user.bio,
		createdAt: data.user.createdAt,
		readme: data.user.repository?.object?.text ?? null,
		discussions: { ...data.user.repositoryDiscussions, ...discussions },
		comments
	};
}

/** Next page of a user's forum posts (profile page "Load more"). */
export async function listUserDiscussions(
	login: string,
	after: string | null
): Promise<DiscussionPage> {
	const repositoryId = await getRepoId();
	const data = await gql<{ user: { repositoryDiscussions: DiscussionPage } | null }>(
		`query ($login: String!, $repositoryId: ID!, $first: Int!, $after: String) {
			user(login: $login) {
				repositoryDiscussions(
					first: $first, after: $after, repositoryId: $repositoryId,
					orderBy: { field: CREATED_AT, direction: DESC }
				) {
					${PROFILE_DISCUSSIONS_PAGE}
				}
			}
		}`,
		{ login, repositoryId, first: forumConfig.content.pageSize, after }
	);
	if (!data.user) throw new GitHubError('User not found.', 404);
	const page = data.user.repositoryDiscussions;
	return { ...page, ...ownProfileNodes(login, page) };
}

/* --------- */
/* Mutations */
/* --------- */

/**
 * Edit a discussion's title, body, and/or category. GitHub only permits this
 * for the author and users with repository write access; the UI gates on the
 * same rule, and the API enforces it server-side regardless.
 */
export async function updateDiscussion(
	discussionId: string,
	changes: { title?: string; body?: string; categoryId?: string }
): Promise<DiscussionEdit> {
	const data = await gql<{
		updateDiscussion: { discussion: DiscussionEdit | null } | null;
	}>(
		`mutation ($input: UpdateDiscussionInput!) {
			updateDiscussion(input: $input) {
				discussion { title body bodyHTML updatedAt lastEditedAt category { ${CATEGORY_FIELDS} } }
			}
		}`,
		{ input: { discussionId, ...changes } }
	);
	const edited = data?.updateDiscussion?.discussion;
	if (!edited) throw new GitHubError('GitHub did not confirm the discussion edit.');
	invalidateDiscussionViews();
	return edited;
}

function invalidateDiscussionViews() {
	overviewPromise = null;
	try {
		for (const prefix of ['discussion', 'overview', 'profile']) invalidateCache(prefix);
	} catch {
		// Browser storage can be unavailable after GitHub has confirmed a change.
	}
}

/** Permanently delete a discussion when the signed-in user has GitHub's permission. */
export async function deleteDiscussion(id: string): Promise<void> {
	const data = await gql<{ deleteDiscussion: { clientMutationId: string | null } | null }>(
		`mutation ($input: DeleteDiscussionInput!) {
			deleteDiscussion(input: $input) { clientMutationId }
		}`,
		{ input: { id } }
	);
	if (!data?.deleteDiscussion) throw new GitHubError('GitHub did not confirm the discussion deletion.');
	invalidateDiscussionViews();
}

/** Delete a comment or reply. GitHub preserves replies when wiping a parent comment. */
export async function deleteDiscussionComment(id: string): Promise<void> {
	const data = await gql<{ deleteDiscussionComment: { clientMutationId: string | null } | null }>(
		`mutation ($input: DeleteDiscussionCommentInput!) {
			deleteDiscussionComment(input: $input) { clientMutationId }
		}`,
		{ input: { id } }
	);
	if (!data?.deleteDiscussionComment) throw new GitHubError('GitHub did not confirm the comment deletion.');
	invalidateDiscussionViews();
}

export async function createDiscussion(opts: {
	categoryId: string;
	title: string;
	body: string;
	article?: boolean;
}): Promise<number> {
	const repositoryId = await getRepoId();
	const body = opts.article ? `${marker}\n\n${opts.body}` : opts.body;
	const data = await gql<{ createDiscussion: { discussion: { number: number } } }>(
		`mutation ($input: CreateDiscussionInput!) {
			createDiscussion(input: $input) { discussion { number } }
		}`,
		{ input: { repositoryId, categoryId: opts.categoryId, title: opts.title, body } }
	);
	invalidateCache('discussions');
	return data.createDiscussion.discussion.number;
}

/**
 * Post a comment (or a reply when `replyToId` is set) and return the created
 * node with everything needed to render it — callers insert it into the
 * thread optimistically instead of refetching the whole discussion.
 */
export async function addComment(
	discussionId: string,
	body: string,
	replyToId?: string
): Promise<Reply> {
	const data = await gql<{ addDiscussionComment: { comment: Reply } }>(
		`mutation ($input: AddDiscussionCommentInput!) {
			addDiscussionComment(input: $input) {
				comment { id bodyHTML createdAt viewerCanDelete ${ACTOR} ${REACTIONS} }
			}
		}`,
		{ input: { discussionId, body, ...(replyToId ? { replyToId } : {}) } }
	);
	// comment counts in lists and the thread itself are now stale
	invalidateCache('discussion');
	return data.addDiscussionComment.comment;
}

export interface ReactionActorPage {
	actors: Actor[];
	totalCount: number;
	pageInfo: PageInfo;
}

export async function listReactionActors(
	subjectId: string,
	content: ReactionContent,
	after: string | null = null
): Promise<ReactionActorPage> {
	const data = await gql<{
		node: {
			reactions?: {
				totalCount: number;
				pageInfo: PageInfo;
				nodes: ({ user: Actor | null } | null)[] | null;
			};
		} | null;
	}>(
		`query ($id: ID!, $content: ReactionContent!, $after: String) {
			node(id: $id) {
				... on Reactable {
					reactions(content: $content, first: 25, after: $after) {
						totalCount
						pageInfo { endCursor hasNextPage }
						nodes { user { login avatarUrl url } }
					}
				}
			}
		}`,
		{ id: subjectId, content, after }
	);
	const reactions = data.node?.reactions;
	if (!reactions) throw new GitHubError('Reactions are unavailable for this post.', 404);
	return {
		actors: (reactions.nodes ?? []).flatMap((reaction) => reaction?.user ? [reaction.user] : []),
		totalCount: reactions.totalCount,
		pageInfo: reactions.pageInfo
	};
}

export async function toggleReaction(subjectId: string, content: ReactionContent, on: boolean) {
	const mutation = on ? 'addReaction' : 'removeReaction';
	await gql(
		`mutation ($input: ${on ? 'AddReactionInput' : 'RemoveReactionInput'}!) {
			${mutation}(input: $input) { clientMutationId }
		}`,
		{ input: { subjectId, content } }
	);
	invalidateCache('discussion');
}

export async function toggleUpvote(subjectId: string, on: boolean) {
	const mutation = on ? 'addUpvote' : 'removeUpvote';
	await gql(
		`mutation ($input: ${on ? 'AddUpvoteInput' : 'RemoveUpvoteInput'}!) {
			${mutation}(input: $input) { clientMutationId }
		}`,
		{ input: { subjectId } }
	);
	invalidateCache('discussion');
}

/* ---------------- */
/* Markdown preview */
/* ---------------- */

/**
 * Render markdown via the GitHub API. `gfm` mode (the default) matches how
 * GitHub renders comments — single newlines become hard breaks. Documents like
 * profile READMEs must use `markdown` mode, which flows single newlines like
 * github.com's file renderer does.
 * Pass `publicFallback` for a public repository to retry without a token when
 * GitHub specifically reports that the token lacks permission to render Markdown.
 */
export async function renderMarkdown(
	text: string,
	opts: { context?: string; mode?: 'gfm' | 'markdown'; publicFallback?: boolean } = {}
): Promise<string> {
	const token = auth.token;
	const body = JSON.stringify({
		text,
		mode: opts.mode ?? 'gfm',
		context: opts.context ?? `${forumConfig.repo.owner}/${forumConfig.repo.name}`
	});
	const render = (credential: string | null) =>
		fetch(managedForum ? `${managedForum.basePath}/api/markdown` : 'https://api.github.com/markdown', {
			method: 'POST',
			headers: {
				...(credential && !managedForum ? { Authorization: `Bearer ${credential}` } : {}),
				'Content-Type': 'application/json'
			},
			body
		});

	let res = await render(token);
	if (opts.publicFallback && token && res.status === 403) {
		const error = (await res.json().catch(() => null)) as { message?: string } | null;
		if (
			error?.message === 'Resource not accessible by integration' ||
			error?.message === 'Resource not accessible by personal access token'
		) {
			res = await render(null);
		}
	}

	if (!res.ok) throw new GitHubError('Markdown preview failed.', res.status);
	return res.text();
}

export type { Viewer };
