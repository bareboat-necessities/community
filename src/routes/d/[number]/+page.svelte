<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import { tick, untrack } from 'svelte';
	import { swr, writeCache } from '$lib/cache';
	import CommentCard from '$lib/components/CommentCard.svelte';
	import DeleteDiscussionItem from '$lib/components/DeleteDiscussionItem.svelte';
	import DiscussionPinLink from '$lib/components/DiscussionPinLink.svelte';
	import Loading from '$lib/components/Loading.svelte';
	import MarkdownEditor from '$lib/components/MarkdownEditor.svelte';
	import ReactionBar from '$lib/components/ReactionBar.svelte';
	import SignInPrompt from '$lib/components/SignInPrompt.svelte';
	import UserBadges from '$lib/components/UserBadges.svelte';
	import { forumConfig, githubDiscussionUrl, githubForumUrl } from '$lib/config';
	import { applyDiscussionDeletions, isDeletedDiscussion, rememberDeletedComment, rememberDeletedDiscussion } from '$lib/discussion-deletions';
	import { applyDiscussionEdit, rememberDiscussionEdit } from '$lib/discussion-edits';
	import {
		addComment,
		deleteDiscussion,
		deleteDiscussionComment,
		getDiscussion,
		getLinkedDiscussionComment,
		isArticle,
		listAdditionalDiscussionParticipants,
		listDiscussionComments,
		listDiscussionReplies,
		stripMarker,
		toggleUpvote,
		updateDiscussion
	} from '$lib/github/api';
	import { auth } from '$lib/github/auth.svelte';
	import { discussionParticipants } from '$lib/github/mention-people';
	import { appendThreadPage, mergeThreadRows } from '$lib/github/thread-pages';
	import type { Actor, Discussion, Reply } from '$lib/github/types';
	import { fetchArchivedDiscussion } from '$lib/archive/client';
	import { participation } from '$lib/participation.svelte';
	import { readState } from '$lib/read-state.svelte';
	import { archiveMode, isAdmin, loadOverview, refreshEditedDiscussionInOverview, removeDeletedDiscussionsFromOverview, ui } from '$lib/ui.svelte';
	import { formatDate, timeAgo } from '$lib/utils';

	let discussion = $state<Discussion | null>(null);
	let loading = $state(true);
	let error = $state<string | null>(null);
	let verifiedForModeration = $state(false);

	let commentBody = $state('');
	let posting = $state(false);
	let commentUploading = $state(false);
	let postError = $state<string | null>(null);
	let upvoteBusy = $state(false);
	let viewRevision = 0;
	let threadMutation = 0;
	let paginationStarted = false;
	let loadingComments = $state(false);
	let commentPageError = $state<string | null>(null);
	let additionalPeople = $state<Actor[]>([]);
	let mentionLookupRequested = $state(false);
	let mentionLookupAttempt = $state(0);
	let loadingMentionPeople = $state(false);
	let mentionLookupFailed = $state(false);

	function requestMentionPeople() {
		mentionLookupRequested = true;
		if (mentionLookupFailed) mentionLookupAttempt++;
	}

	const mentionEditorProps = $derived({
		mentionPeople: discussion ? discussionParticipants(discussion, additionalPeople) : [],
		loadingMentionPeople,
		onMentionOpen: requestMentionPeople,
		retryMentionPeople: mentionLookupFailed ? requestMentionPeople : undefined
	});

	$effect(() => {
		const thread = discussion;
		const token = auth.token;
		mentionLookupAttempt;
		if (!mentionLookupRequested || !thread || !token) return;
		let current = true;
		loadingMentionPeople = true;
		mentionLookupFailed = false;
		untrack(() => listAdditionalDiscussionParticipants(thread)).then(
			(people) => {
				if (!current) return;
				additionalPeople = people;
				loadingMentionPeople = false;
			},
			() => {
				if (!current) return;
				loadingMentionPeople = false;
				mentionLookupFailed = true;
			}
		);
		return () => { current = false; };
	});

	const number = $derived.by(() => {
		const param = page.params.number ?? '';
		const value = Number(param);
		return /^[1-9]\d*$/.test(param) && Number.isSafeInteger(value) ? value : null;
	});
	const article = $derived(discussion ? isArticle(discussion.body) : false);
	const canEdit = $derived(auth.signedIn && !navigating.to && discussion?.number === number && discussion?.viewerCanUpdate === true);
	const canModerate = $derived(auth.signedIn && verifiedForModeration && !loading && !navigating.to && number !== null && discussion?.number === number);
	const reactionPeopleViewer = $derived.by(() => {
		const login = auth.viewer?.login;
		if (!canModerate || !login) return null;
		const author = discussion?.author?.login.toLowerCase() === login.toLowerCase();
		const repositoryAdmin = ui.viewerPermissionAccount === login && ui.viewerPermission === 'ADMIN';
		return author || repositoryAdmin || isAdmin(login) ? login : null;
	});
	const githubThreadUrl = $derived(number === null ? githubForumUrl : githubDiscussionUrl(number));

	const reportUrl = $derived(
		`https://github.com/contact/report-content?content_url=${encodeURIComponent(githubThreadUrl)}`
	);

	// inline moderation editor
	let editing = $state(false);
	let editTitle = $state('');
	let editCategoryId = $state('');
	let editBody = $state('');
	let editBusy = $state(false);
	let editUploading = $state(false);
	let editError = $state<string | null>(null);

	function startEdit() {
		if (!canEdit || !discussion) return;
		editTitle = discussion.title;
		editCategoryId = discussion.category.id;
		editBody = stripMarker(discussion.body);
		editError = null;
		editing = true;
	}

	async function saveEdit(e: SubmitEvent) {
		e.preventDefault();
		const target = discussion;
		if (!canEdit || !target || editBusy || editUploading || !editTitle.trim() || !editBody.trim()) return;
		const token = auth.token;
		const revision = viewRevision;
		const currentView = () => viewRevision === revision && auth.token === token;
		editBusy = true;
		editError = null;
		try {
			// preserve the post's article/post type
			const body = article
				? `${forumConfig.content.articles.marker}\n\n${editBody}`
				: editBody;
			const updated = await updateDiscussion(target.id, {
				title: editTitle.trim(),
				body,
				categoryId: editCategoryId
			});
			if (auth.token !== token) return;
			rememberDiscussionEdit(target, updated);
			refreshEditedDiscussionInOverview(target.number);
			if (number === target.number && discussion?.id === target.id) {
				discussion = applyDiscussionEdit(discussion);
				readState.markRead(discussion);
				persist();
			}
			if (currentView()) editing = false;
		} catch (err) {
			if (currentView()) editError = err instanceof Error ? err.message : 'Failed to save changes.';
		} finally {
			if (currentView()) editBusy = false;
		}
	}

	async function removeDiscussion(id: string) {
		const target = discussion;
		const revision = viewRevision;
		if (!canModerate || !target || target.id !== id) throw new Error('Open the discussion again to delete it.');
		if (!target.viewerCanDelete) throw new Error('GitHub did not grant permission to delete this discussion.');
		await deleteDiscussion(id);
		rememberDeletedDiscussion(target.number);
		removeDeletedDiscussionsFromOverview();
		void loadOverview();
		if (viewRevision === revision && number === target.number && discussion?.id === id && !navigating.to) {
			discussion = null;
			error = 'This discussion was deleted.';
			await goto(resolve('/')).catch(() => { /* The deleted discussion message has a link back. */ });
		}
	}

	async function removeComment(id: string) {
		const thread = discussion;
		const permitted = thread?.comments.nodes.some((comment) =>
			(comment.id === id && comment.viewerCanDelete) ||
			comment.replies.nodes.some((reply) => reply.id === id && reply.viewerCanDelete)
		);
		if (!canModerate || !thread || !permitted) throw new Error('GitHub did not grant permission to delete this comment.');
		const token = auth.token;
		const revision = viewRevision;
		const stillViewing = () => viewRevision === revision && auth.token === token && discussion?.id === thread.id;
		await deleteDiscussionComment(id);
		rememberDeletedComment(id);
		if (!stillViewing() || !discussion) return;
		discussion = applyDiscussionDeletions(discussion);
		persist();
		if (paginationStarted) return;
		const mutation = threadMutation;
		void getDiscussion(thread.number).then((fresh) => {
			if (!stillViewing() || threadMutation !== mutation || paginationStarted) return;
			discussion = applyDiscussionDeletions(applyDiscussionEdit(fresh));
			readState.markRead(discussion);
			persist();
		}).catch(() => { /* The confirmed local deletion remains visible if refresh fails. */ });
	}

	$effect(() => {
		const requestedNumber = number;
		const readOnly = archiveMode();
		const token = auth.token;
		if (requestedNumber === null || auth.loading || (!auth.signedIn && !readOnly)) return;
		let current = true;
		void load(requestedNumber, readOnly, () => current && token === auth.token);
		return () => {
			current = false;
		};
	});

	async function load(requestedNumber: number, readOnly: boolean, isCurrent: () => boolean) {
		viewRevision += 1;
		loading = true;
		verifiedForModeration = false;
		error = null;
		discussion = null;
		paginationStarted = false;
		loadingComments = false;
		commentPageError = null;
		additionalPeople = [];
		mentionLookupRequested = false;
		loadingMentionPeople = false;
		mentionLookupFailed = false;
		editing = false;
		editBusy = false;
		commentBody = '';
		postError = null;
		posting = false;
		function display(fresh: Discussion, verified: boolean) {
			if (!isCurrent() || fresh.number !== requestedNumber) return;
			if (isDeletedDiscussion(fresh.number)) {
				discussion = null;
				error = 'This discussion was deleted.';
				loading = false;
				return;
			}
			const visible = applyDiscussionDeletions(applyDiscussionEdit(fresh));
			discussion = visible;
			verifiedForModeration = verified;
			loading = false;
			untrack(() => {
				readState.markRead(visible);
				const incoming = participation.rememberDiscussion(visible);
				if (incoming !== undefined) readState.markRevisionRead(visible.id, incoming);
			});
		}
		try {
			if (isDeletedDiscussion(requestedNumber)) {
				error = 'This discussion was deleted.';
				return;
			}
			if (readOnly) {
				const archived = await fetchArchivedDiscussion(requestedNumber);
				if (!isCurrent()) return;
				if (!archived || archived.number !== requestedNumber) {
					error = 'This discussion is unavailable in the archive.';
					return;
				}
				display(archived, false);
			} else {
				await swr(`discussion:${requestedNumber}`, async () => {
					return applyDiscussionDeletions(applyDiscussionEdit(await getDiscussion(requestedNumber)));
				}, (fresh, { fromCache }) => display(fresh, !fromCache));
			}
			await scrollToMessage(isCurrent);
		} catch (err) {
			if (isCurrent()) error = err instanceof Error ? err.message : 'Failed to load discussion.';
		} finally {
			if (isCurrent()) loading = false;
		}
	}

	async function scrollToMessage(isCurrent: () => boolean) {
		const hash = page.url.hash;
		if (!hash) return;
		try {
			const anchor = decodeURIComponent(hash.slice(1));
			await tick();
			if (!isCurrent() || page.url.hash !== hash) return;
			let target = document.getElementById(anchor);
			const thread = discussion;
			if (!target && verifiedForModeration && thread && /^[\w+/=-]{8,200}$/.test(anchor)) {
				const linked = await getLinkedDiscussionComment(thread.id, anchor);
				if (!linked || !isCurrent() || discussion?.id !== thread.id || page.url.hash !== hash) return;
				const existing = discussion.comments.nodes.find(({ id }) => id === linked.id);
				if (existing) existing.replies.nodes = mergeThreadRows(existing.replies.nodes, linked.replies.nodes.filter(({ id }) => id === anchor));
				else discussion.comments.nodes = mergeThreadRows(discussion.comments.nodes, [linked]);
				paginationStarted = true;
				updateVisibleMessages(discussion);
				await tick();
				target = document.getElementById(anchor);
			}
			if (isCurrent() && page.url.hash === hash) target?.scrollIntoView({ block: 'start' });
		} catch {
			// An unavailable link must not hide the discussion or its other replies.
		}
	}

	async function loadMoreComments() {
		const thread = discussion;
		const after = thread?.comments.pageInfo.endCursor;
		if (!canModerate || !thread || !thread.comments.pageInfo.hasNextPage || !after || loadingComments) return;
		const current = currentDiscussion(thread.id);
		paginationStarted = true;
		loadingComments = true;
		commentPageError = null;
		try {
			const page = await listDiscussionComments(thread.id, after);
			const visible = current();
			if (!visible) return;
			visible.comments = appendThreadPage(visible.comments, page);
			updateVisibleMessages(visible);
		} catch (err) {
			if (current()) commentPageError = err instanceof Error ? err.message : 'Could not load more comments.';
		} finally {
			if (current()) loadingComments = false;
		}
	}

	async function loadMoreReplies(commentId: string) {
		const thread = discussion;
		const comment = thread?.comments.nodes.find(({ id }) => id === commentId);
		const cursor = comment?.replies.pageInfo;
		if (!canModerate || !thread || !cursor?.hasNextPage || !cursor.endCursor) return;
		const current = currentDiscussion(thread.id);
		paginationStarted = true;
		const page = await listDiscussionReplies(commentId, cursor.endCursor);
		const visible = current();
		const parent = visible?.comments.nodes.find(({ id }) => id === commentId);
		if (!visible || !parent) return;
		parent.replies = appendThreadPage(parent.replies, page);
		updateVisibleMessages(visible);
	}

	function currentDiscussion(id: string) {
		const token = auth.token;
		const revision = viewRevision;
		return () => viewRevision === revision && auth.token === token && discussion?.id === id ? discussion : null;
	}

	function updateVisibleMessages(thread: Discussion) {
		const visible = applyDiscussionDeletions(thread);
		discussion = visible;
		const incoming = participation.rememberDiscussion(visible);
		if (incoming !== undefined) readState.markRevisionRead(visible.id, incoming);
		persist();
	}

	/** Persist the locally-updated thread so the cache stays fresh */
	function persist() {
		if (discussion) {
			threadMutation += 1;
			try {
				writeCache(`discussion:${number}`, $state.snapshot(discussion));
			} catch {
				// Keep the displayed update when browser storage is blocked.
			}
		}
	}

	function recordReplyActivity(thread: Discussion, reply: Reply) {
		if (!thread.updatedAt || Date.parse(reply.createdAt) > Date.parse(thread.updatedAt)) {
			thread.updatedAt = reply.createdAt;
		}
		readState.markRead(thread);
		participation.rememberReply(thread.number, reply.createdAt, auth.viewer?.login);
	}

	async function submitComment(e: SubmitEvent) {
		e.preventDefault();
		if (!auth.signedIn || !discussion || discussion.locked || posting || commentUploading || !commentBody.trim()) return;
		const token = auth.token;
		const revision = viewRevision;
		posting = true;
		postError = null;
		try {
			// the mutation returns the created comment — insert it directly
			// instead of refetching the whole thread
			const created = await addComment(discussion.id, commentBody);
			if (viewRevision !== revision || auth.token !== token || !discussion) return;
			if (!discussion.comments.nodes.some((comment) => comment.id === created.id)) {
				discussion.comments.nodes.push({
					...created,
					isAnswer: false,
					replies: { totalCount: 0, nodes: [] }
				});
				discussion.comments.totalCount += 1;
			}
			recordReplyActivity(discussion, created);
			commentBody = '';
			persist();
		} catch (err) {
			if (viewRevision === revision && auth.token === token) {
				postError = err instanceof Error ? err.message : 'Failed to post comment.';
			}
		} finally {
			if (viewRevision === revision) posting = false;
		}
	}

	function replyHandler(discussionId: string, commentId: string) {
		return (reply: Reply) => {
			if (discussion?.id !== discussionId) return;
			const parent = discussion.comments.nodes.find((comment) => comment.id === commentId);
			if (!parent || parent.replies.nodes.some((node) => node.id === reply.id)) return;
			parent.replies.nodes.push(reply);
			parent.replies.totalCount += 1;
			recordReplyActivity(discussion, reply);
			persist();
		};
	}

	function signInToComment() {
		const returnTo = new URL(location.href);
		returnTo.hash = 'comments';
		ui.signInReturnTo = returnTo.href;
		ui.signInOpen = true;
	}

	async function upvote() {
		if (!auth.signedIn) {
			ui.signInOpen = true;
			return;
		}
		if (!discussion || upvoteBusy) return;
		upvoteBusy = true;
		const on = !discussion.viewerHasUpvoted;
		discussion.viewerHasUpvoted = on;
		discussion.upvoteCount += on ? 1 : -1;
		try {
			await toggleUpvote(discussion.id, on);
		} catch {
			discussion.viewerHasUpvoted = !on;
			discussion.upvoteCount += on ? -1 : 1;
		} finally {
			upvoteBusy = false;
		}
	}
</script>

<svelte:head>
	<title>{discussion ? `${discussion.title} — ${forumConfig.site.name}` : forumConfig.site.name}</title>
</svelte:head>

{#if number === null}
	<div class="rounded-2xl border border-dashed border-fd-border px-4 py-16 text-center">
		<h1 class="font-medium">Discussion not found</h1>
		<a href={resolve('/')} class="mt-3 inline-block text-sm text-fd-link hover:underline">
			Back to all discussions
		</a>
	</div>
{:else if auth.loading}
	<Loading />
{:else if !auth.signedIn && !archiveMode()}
	<SignInPrompt />
{:else if loading || (discussion && discussion.number !== number)}
	<Loading />
{:else if error || !discussion}
	<div class="rounded-2xl border border-dashed border-fd-border px-4 py-16 text-center">
		<h1 class="font-medium">{error ?? 'Discussion not found.'}</h1>
		<div class="mt-3 flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm text-fd-link">
			<a href={githubThreadUrl} class="hover:underline">Open on GitHub</a>
			<a href={resolve('/')} class="hover:underline">Back to all discussions</a>
		</div>
	</div>
{:else}
	<article class={article ? 'mx-auto max-w-3xl' : ''}>
		<nav class="mb-4 text-sm text-fd-muted-foreground">
			<a href={resolve('/')} class="hover:text-fd-foreground">Forum</a>
			<span class="mx-1.5">/</span>
			<a href={resolve('/t/[slug]', { slug: discussion.category.slug })} class="hover:text-fd-foreground">
				{discussion.category.name}
			</a>
		</nav>

		<div class="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
			<div class="min-w-0">
				{#if article}
					<p class="mb-2 text-xs font-semibold tracking-widest text-fd-link uppercase">Article</p>
				{/if}
				<h1 class="font-bold tracking-tight wrap-anywhere {article ? 'text-3xl sm:text-4xl' : 'text-2xl'}">
					{discussion.title}
				</h1>
			</div>
			<a
				href={githubThreadUrl}
				class="shrink-0 rounded-lg border border-fd-border px-3 py-2 text-sm font-medium text-fd-link hover:bg-fd-accent"
			>
				Open on GitHub
			</a>
		</div>

		<div class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-fd-muted-foreground">
			{#if discussion.author}
				<span class="inline-flex items-center gap-2">
					<img
						src={discussion.author.avatarUrl}
						alt={discussion.author.login}
						class="size-6 rounded-full border border-fd-border"
					/>
					<a
						href={resolve('/u/[login]', { login: discussion.author.login })}
						class="font-medium text-fd-foreground hover:underline"
					>
						{discussion.author.login}
					</a>
					<UserBadges login={discussion.author.login} />
				</span>
			{/if}
			<span title={formatDate(discussion.createdAt)}>{timeAgo(discussion.createdAt)}</span>
			{#if discussion.locked}
				<span class="inline-flex items-center gap-1 rounded-full border border-fd-border px-2 py-0.5 text-xs">
					<svg class="size-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg>
					Locked
				</span>
			{/if}
			<DiscussionPinLink {discussion} pinned={ui.pinned.some((pin) => pin.number === discussion?.number)} showStatus />

			<span class="ml-auto inline-flex items-center gap-1 text-xs">
				{#if canEdit && !editing}
					<button
						type="button"
						onclick={startEdit}
						class="rounded-md px-2 py-1 font-medium text-fd-muted-foreground transition-colors hover:bg-fd-accent hover:text-fd-accent-foreground"
					>
						Edit
					</button>
				{/if}
				{#if canModerate && discussion.viewerCanDelete && !editing}
					{#key discussion.id}
						<DeleteDiscussionItem kind="discussion" targetId={discussion.id} discussion={{ number: discussion.number, title: discussion.title }} onDelete={removeDiscussion} />
					{/key}
				{/if}
				<a
					href={reportUrl}
					target="_blank"
					rel="noreferrer"
					title="Report this content to GitHub"
					class="rounded-md px-2 py-1 text-fd-muted-foreground transition-colors hover:bg-fd-accent hover:text-fd-accent-foreground"
				>
					Report
				</a>
			</span>
		</div>

		{#if editing}
			<form onsubmit={saveEdit} class="mt-6 flex flex-col gap-4 rounded-2xl border border-fd-border bg-fd-card p-4">
				<div>
					<label class="mb-1 block text-sm font-medium" for="dk-edit-title">Title</label>
					<input
						id="dk-edit-title"
						type="text"
						bind:value={editTitle}
						maxlength="256"
						class="w-full rounded-lg border border-fd-border bg-fd-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-fd-ring"
					/>
				</div>
				<div>
					<label class="mb-1 block text-sm font-medium" for="dk-edit-topic">Topic</label>
					<select
						id="dk-edit-topic"
						bind:value={editCategoryId}
						class="w-full rounded-lg border border-fd-border bg-fd-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-fd-ring sm:max-w-xs"
					>
						{#each ui.categories as category (category.id)}
							<option value={category.id}>{category.name}</option>
						{/each}
					</select>
				</div>
				<div>
					<span class="mb-1 block text-sm font-medium">Body</span>
					<MarkdownEditor bind:value={editBody} bind:uploading={editUploading} uploadDisabled={editBusy} rows={10} />
				</div>
				{#if editError}
					<p class="rounded-xl border border-red-500/30 bg-red-500/5 p-3 text-sm text-red-500">{editError}</p>
				{/if}
				<div class="flex justify-end gap-2">
					<button
						type="button"
						onclick={() => (editing = false)}
						disabled={editBusy}
						class="rounded-lg px-4 py-2 text-sm text-fd-muted-foreground hover:bg-fd-accent"
					>
						Cancel
					</button>
					<button
						type="submit"
						disabled={editBusy || editUploading || !editTitle.trim() || !editBody.trim()}
						class="rounded-lg bg-fd-primary px-4 py-2 text-sm font-medium text-fd-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
					>
						{editBusy ? 'Saving…' : 'Save changes'}
					</button>
				</div>
			</form>
		{:else}
			<div class="markdown mt-6 {article ? 'text-base leading-8' : ''}">
				{@html discussion.bodyHTML}
			</div>
		{/if}

		<div class="mt-6 flex flex-wrap items-center gap-3 border-b border-fd-border pb-6">
			{#if forumConfig.features.upvotes && archiveMode()}
				<span class="inline-flex items-center gap-1.5 rounded-full border border-fd-border px-3 py-1 text-sm">
					<svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6" /></svg>
					{discussion.upvoteCount}
					<span class="sr-only">{discussion.upvoteCount === 1 ? 'upvote' : 'upvotes'}</span>
				</span>
			{:else if forumConfig.features.upvotes}
			<button
				type="button"
				onclick={upvote}
				class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors {discussion.viewerHasUpvoted
					? 'border-fd-ring bg-fd-accent font-medium'
					: 'border-fd-border hover:bg-fd-accent'}"
			>
				<svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6" /></svg>
				{discussion.upvoteCount}
			</button>
			{/if}
			{#if forumConfig.features.reactions}
				<ReactionBar
					subjectId={discussion.id}
					groups={discussion.reactionGroups}
					readOnly={archiveMode()}
					{reactionPeopleViewer}
				/>
			{/if}
		</div>

		<section id="comments" class="mt-8 scroll-mt-24">
			<h2 class="mb-4 text-lg font-semibold">
				{discussion.comments.totalCount}
				{discussion.comments.totalCount === 1 ? 'comment' : 'comments'}
			</h2>

			<div class="flex flex-col gap-4">
				{#each discussion.comments.nodes as comment (comment.id)}
					<CommentCard
						{comment}
						discussionId={discussion.id}
						locked={discussion.locked}
						githubThreadUrl={archiveMode() ? githubThreadUrl : undefined}
						onposted={replyHandler(discussion.id, comment.id)}
						ondelete={removeComment}
						onloadreplies={canModerate ? loadMoreReplies : undefined}
						moderationEnabled={canModerate}
						{...mentionEditorProps}
					/>
				{/each}
			</div>
			{#if canModerate && discussion.comments.pageInfo.hasNextPage && discussion.comments.pageInfo.endCursor}
				<div class="mt-4">
					<button type="button" onclick={loadMoreComments} disabled={loadingComments} class="rounded-lg border border-fd-border px-3 py-2 text-sm font-medium hover:bg-fd-accent disabled:opacity-50">
						{loadingComments ? 'Loading comments…' : 'Load more comments'}
					</button>
					{#if commentPageError}<p role="alert" class="mt-2 text-sm text-red-500">{commentPageError}</p>{/if}
				</div>
			{/if}

			{#if discussion.locked}
				<p class="mt-6 rounded-xl border border-fd-border bg-fd-muted/50 p-4 text-sm text-fd-muted-foreground">
					This discussion is locked.
					<a href={githubThreadUrl} class="ml-1 font-medium text-fd-link hover:underline">Open on GitHub</a>
				</p>
			{:else if !auth.signedIn && !auth.canSignIn}
				<div class="mt-6 rounded-xl border border-fd-border bg-fd-muted/50 p-4 text-center">
					<a href={githubThreadUrl} class="text-sm font-medium text-fd-link hover:underline">
						Reply on GitHub
					</a>
				</div>
			{:else if !auth.signedIn}
				<div class="mt-6 rounded-xl border border-fd-border bg-fd-muted/50 p-4 text-center text-sm text-fd-muted-foreground">
					<button
						type="button"
						onclick={signInToComment}
						class="font-medium text-fd-link hover:underline"
					>
						Sign in to comment
					</button>
				</div>
			{:else}
				<form onsubmit={submitComment} class="mt-6">
					<h3 class="mb-2 text-sm font-medium">Add a comment</h3>
					<MarkdownEditor bind:value={commentBody} bind:uploading={commentUploading} uploadDisabled={posting} label="Comment" {...mentionEditorProps} />
					{#if postError}<p role="alert" class="mt-2 text-sm text-red-500">{postError}</p>{/if}
					<div class="mt-3 flex justify-end">
						<button
							type="submit"
							disabled={posting || commentUploading || !commentBody.trim()}
							class="rounded-lg bg-fd-primary px-4 py-2 text-sm font-medium text-fd-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
						>
							{posting ? 'Posting…' : 'Comment'}
						</button>
					</div>
				</form>
			{/if}
		</section>
	</article>
{/if}
