<script lang="ts">
	import { resolve } from '$app/paths';
	import { forumConfig } from '$lib/config';
	import { isDeletedComment } from '$lib/discussion-deletions';
	import { addComment } from '$lib/github/api';
	import { auth } from '$lib/github/auth.svelte';
	import type { Actor, Comment, Reply } from '$lib/github/types';
	import { ui } from '$lib/ui.svelte';
	import { timeAgo } from '$lib/utils';
	import DeleteDiscussionItem from './DeleteDiscussionItem.svelte';
	import MarkdownEditor from './MarkdownEditor.svelte';
	import ReactionBar from './ReactionBar.svelte';
	import UserBadges from './UserBadges.svelte';

	let {
		comment,
		discussionId,
		locked = false,
		githubThreadUrl,
		onposted,
		ondelete,
		onloadreplies,
		moderationEnabled,
		mentionPeople,
		loadingMentionPeople,
		onMentionOpen,
		retryMentionPeople
	}: {
		comment: Comment & { url?: string };
		discussionId: string;
		locked?: boolean;
		githubThreadUrl?: string;
		/** Called with the created reply — the parent inserts it into the thread */
		onposted: (reply: Reply) => void;
		ondelete: (id: string) => Promise<void>;
		onloadreplies?: (id: string) => Promise<void>;
		moderationEnabled: boolean;
		mentionPeople: readonly Actor[];
		loadingMentionPeople: boolean;
		onMentionOpen: () => void;
		retryMentionPeople?: () => void;
	} = $props();

	let replying = $state(false);
	let replyBody = $state('');
	let busy = $state(false);
	let uploading = $state(false);
	let error = $state<string | null>(null);
	let loadingReplies = $state(false);
	let replyPageError = $state<string | null>(null);
	const githubCommentUrl = $derived(
		githubThreadUrl && `${githubThreadUrl}${comment.url?.match(/#discussioncomment-\d+$/)?.[0] ?? ''}`
	);
	const viewer = $derived(auth.viewer?.login.toLowerCase());
	const deleted = $derived(Boolean(comment.deletedAt) || isDeletedComment(comment.id));
	const hidden = $derived(deleted || comment.isMinimized === true);
	const hasMoreReplies = $derived(Boolean(onloadreplies && comment.replies.pageInfo?.hasNextPage && comment.replies.pageInfo.endCursor));
	const ownComment = $derived(isOwn(comment.author));
	const ownReply = $derived(comment.replies.nodes.some((reply) => isOwn(reply.author)));

	function isOwn(author: Comment['author']) {
		return !!viewer && author?.login.toLowerCase() === viewer;
	}

	function startReply() {
		if (locked || hidden) return;
		if (!auth.signedIn) {
			const returnTo = new URL(location.href);
			returnTo.hash = comment.id;
			ui.signInReturnTo = returnTo.href;
			ui.signInOpen = true;
			return;
		}
		replying = true;
	}

	async function submitReply(e: SubmitEvent) {
		e.preventDefault();
		if (busy || uploading || locked || hidden || !auth.signedIn || !replyBody.trim()) return;
		const token = auth.token;
		const publishReply = onposted;
		busy = true;
		error = null;
		try {
			const reply = await addComment(discussionId, replyBody, comment.id);
			if (auth.token !== token) return;
			replyBody = '';
			replying = false;
			publishReply(reply);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Failed to post reply.';
		} finally {
			busy = false;
		}
	}

	async function loadReplies() {
		if (!onloadreplies || !hasMoreReplies || loadingReplies) return;
		loadingReplies = true;
		replyPageError = null;
		try {
			await onloadreplies(comment.id);
		} catch (err) {
			replyPageError = err instanceof Error ? err.message : 'Could not load more replies.';
		} finally {
			loadingReplies = false;
		}
	}
</script>

{#snippet authorLine(author: Comment['author'], createdAt: string)}
	{#if author}
		<img
			src={author.avatarUrl}
			alt={author.login}
			class="size-7 rounded-full border border-fd-border"
			loading="lazy"
		/>
		<a
			href={resolve('/u/[login]', { login: author.login })}
			class="text-sm font-medium hover:underline"
		>
			{author.login}
		</a>
		<UserBadges login={author.login} />
	{:else}
		<div class="size-7 rounded-full bg-fd-muted"></div>
		<span class="text-sm font-medium text-fd-muted-foreground">Deleted user</span>
	{/if}
	<span class="text-xs text-fd-muted-foreground">{timeAgo(createdAt)}</span>
{/snippet}

{#snippet answerBadge()}
	<span
		class="ml-auto inline-flex items-center gap-1 rounded-full border border-green-500/40 px-2 py-0.5 text-xs font-medium text-green-600 dark:text-green-400"
	>
		<svg class="size-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
		Answer
	</span>
{/snippet}

<article
	class="scroll-mt-24 rounded-xl border bg-fd-card {comment.isAnswer
		? 'border-green-500/40'
		: ownComment || ownReply ? 'border-fd-primary/45' : 'border-fd-border'}"
	id={comment.id}
>
	{#if !hidden}
		<div class="flex flex-wrap items-center gap-2 border-b border-fd-border px-4 py-2.5">
			{@render authorLine(comment.author, comment.createdAt)}
			{#if ownComment || ownReply}
				<span class="rounded-full bg-fd-accent px-2 py-0.5 text-xs font-semibold text-fd-accent-foreground">{ownComment ? 'Your comment' : 'Participating'}</span>
			{/if}
			{#if comment.isAnswer}
				{@render answerBadge()}
			{/if}
		</div>
	{/if}

	{#if hidden}
		<p class="px-4 py-3 text-sm text-fd-muted-foreground">{deleted ? 'Comment deleted.' : 'GitHub minimized this comment.'}</p>
	{:else}
		<div class="markdown px-4 py-3">
			{@html comment.bodyHTML}
		</div>
	{/if}

	{#if !hidden}
		<div class="flex flex-wrap items-center gap-3 px-4 pb-3">
			{#if forumConfig.features.reactions}
				<ReactionBar subjectId={comment.id} groups={comment.reactionGroups} readOnly={!!githubThreadUrl} />
			{/if}
			<div class="ml-auto flex flex-wrap items-center gap-2">
				{#if !locked && githubCommentUrl && !auth.canSignIn}
					<a href={githubCommentUrl} class="text-sm font-medium text-fd-link hover:underline">Reply on GitHub</a>
				{:else if !locked && (auth.signedIn || auth.canSignIn)}
					<button type="button" onclick={startReply} class="text-xs font-medium text-fd-muted-foreground hover:text-fd-foreground">Reply</button>
				{/if}
				{#if moderationEnabled && comment.viewerCanDelete}
					<DeleteDiscussionItem kind="comment" targetId={comment.id} hasReplies={comment.replies.totalCount > 0} onDelete={ondelete} />
				{/if}
			</div>
		</div>
	{/if}

	{#if comment.replies.nodes.length > 0 || hasMoreReplies || replying}
		<div class="space-y-3 border-t border-fd-border bg-fd-muted/30 px-4 py-3">
			{#each comment.replies.nodes as reply (reply.id)}
				{@const yours = isOwn(reply.author)}
				<div id={reply.id} class="flex scroll-mt-24 gap-2.5">
					<div class="mt-1 w-0.5 shrink-0 rounded {reply.isAnswer ? 'bg-green-500/50' : yours ? 'bg-fd-primary/65' : 'bg-fd-border'}"></div>
					<div class="min-w-0 flex-1">
						<div class="flex flex-wrap items-center gap-2">
							{@render authorLine(reply.author, reply.createdAt)}
							{#if yours}
								<span class="rounded-full bg-fd-accent px-2 py-0.5 text-xs font-semibold text-fd-accent-foreground">Your reply</span>
							{/if}
							{#if reply.isAnswer}
								{@render answerBadge()}
							{/if}
							{#if moderationEnabled && reply.viewerCanDelete}
								<DeleteDiscussionItem kind="reply" targetId={reply.id} onDelete={ondelete} />
							{/if}
						</div>
						<div class="markdown mt-1 text-sm">
							{@html reply.bodyHTML}
						</div>
						{#if forumConfig.features.reactions}
							<div class="mt-1.5">
								<ReactionBar subjectId={reply.id} groups={reply.reactionGroups} readOnly={!!githubThreadUrl} />
							</div>
						{/if}
					</div>
				</div>
			{/each}

			{#if hasMoreReplies}
				<div>
					<button type="button" onclick={loadReplies} disabled={loadingReplies} class="rounded-lg border border-fd-border px-3 py-1.5 text-sm font-medium hover:bg-fd-accent disabled:opacity-50">
						{loadingReplies ? 'Loading replies…' : 'Load more replies'}
					</button>
					{#if replyPageError}<p role="alert" class="mt-2 text-sm text-red-500">{replyPageError}</p>{/if}
				</div>
			{/if}

			{#if replying && !hidden}
				<form onsubmit={submitReply} class="pt-1">
					<MarkdownEditor bind:value={replyBody} bind:uploading uploadDisabled={busy || locked} label="Reply" rows={3} placeholder="Write a reply…" {mentionPeople} {loadingMentionPeople} {onMentionOpen} {retryMentionPeople} />
					{#if error}<p role="alert" class="mt-2 text-sm text-red-500">{error}</p>{/if}
					<div class="mt-2 flex justify-end gap-2">
						<button
							type="button"
							onclick={() => (replying = false)}
							disabled={busy}
							class="rounded-lg px-3 py-1.5 text-sm text-fd-muted-foreground hover:bg-fd-accent"
						>
							Cancel
						</button>
						<button
							type="submit"
							disabled={busy || uploading || !replyBody.trim()}
							class="rounded-lg bg-fd-primary px-3 py-1.5 text-sm font-medium text-fd-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
						>
							{busy ? 'Posting…' : 'Post reply'}
						</button>
					</div>
				</form>
			{/if}
		</div>
	{/if}
</article>
