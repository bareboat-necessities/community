<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { forumConfig } from '$lib/config';
	import { auth } from '$lib/github/auth.svelte';
	import type { DiscussionListItem } from '$lib/github/types';
	import { participation } from '$lib/participation.svelte';
	import { readState } from '$lib/read-state.svelte';
	import { ui } from '$lib/ui.svelte';
	import DiscussionRow from './DiscussionRow.svelte';
	import PinnedList from './PinnedList.svelte';
	import ReplyEnvelope from './ReplyEnvelope.svelte';

	let {
		discussions,
		pinned,
		showCategory = true,
		emptyMessage = 'No discussions yet.'
	}: { discussions: DiscussionListItem[]; pinned: DiscussionListItem[]; showCategory?: boolean; emptyMessage?: string } = $props();

	const filters = [
		{ id: 'all', label: 'All', requiresAccount: false },
		{ id: 'needs-reply', label: 'Awaiting reply', requiresAccount: true },
		{ id: 'unread', label: 'Unread', requiresAccount: false },
		{ id: 'read', label: 'Read', requiresAccount: false },
		{ id: 'participating', label: 'Participating', requiresAccount: true },
		{ id: 'mentioned', label: 'Mentioned', requiresAccount: true }
	] as const;
	type Filter = (typeof filters)[number]['id'];
	type Feed = { pinned: DiscussionListItem[]; discussions: DiscussionListItem[] };
	const filterId = $props.id();
	let visible = $state(forumConfig.content.pageSize);
	let readNotice = $state('');
	let readConfirmation: HTMLDialogElement;
	let cancelReadButton: HTMLButtonElement;
	let markAllButton: HTMLButtonElement;
	let confirmingAccount: string | null | undefined;
	const undoId = $derived(readState.bulkUndoId);
	const filter = $derived(filters.find(({ id }) => id === page.url.searchParams.get('filter')) ?? filters[0]);
	const active = $derived(!auth.signedIn && filter.requiresAccount ? 'all' : filter.id);
	const accountFilter = $derived(auth.signedIn && filter.requiresAccount);
	const activityPending = $derived(participation.status === 'idle' || participation.status === 'loading');
	const pending = $derived(accountFilter && activityPending);
	const feeds = $derived.by(() => {
		const groups: Record<Filter, Feed> = {
			all: { pinned: [], discussions: [] },
			'needs-reply': { pinned: [], discussions: [] },
			unread: { pinned: [], discussions: [] },
			read: { pinned: [], discussions: [] },
			participating: { pinned: [], discussions: [] },
			mentioned: { pinned: [], discussions: [] }
		};
		const seen = new Set<string>();
		const signedIn = auth.signedIn;

		function addPosts(posts: DiscussionListItem[], location: keyof Feed) {
			for (const post of posts) {
				if (seen.has(post.id)) continue;
				seen.add(post.id);
				groups.all[location].push(post);
				groups[readState.isUnread(post) ? 'unread' : 'read'][location].push(post);
				if (signedIn && participation.replyNeededAt(post.number) !== null) groups['needs-reply'][location].push(post);
				if (signedIn && participation.isParticipating(post)) groups.participating[location].push(post);
				if (signedIn && participation.isMentioned(post)) groups.mentioned[location].push(post);
			}
		}

		addPosts(pinned, 'pinned');
		addPosts(discussions, 'discussions');
		return groups;
	});
	const visiblePins = $derived(feeds[active].pinned);
	const matching = $derived(feeds[active].discussions);
	const message = $derived({
		all: emptyMessage,
		'needs-reply': 'No discussions are awaiting your reply here.',
		unread: 'No unread discussions.',
		read: 'No discussions read yet.',
		participating: 'No discussions you’ve participated in here.',
		mentioned: 'No discussions mention you here.'
	}[active]);

	function selectFilter(next: Filter) {
		const url = new URL(page.url);
		if (next === 'all') url.searchParams.delete('filter');
		else url.searchParams.set('filter', next);
		visible = forumConfig.content.pageSize;
		void goto(url, { replaceState: true, noScroll: true, keepFocus: true });
	}

	function openReadConfirmation() {
		if (readConfirmation.open) return;
		confirmingAccount = auth.viewer?.login ?? null;
		readConfirmation.showModal();
		cancelReadButton.focus();
	}

	function markAllAsRead(event: SubmitEvent) {
		event.preventDefault();
		if (!readConfirmation.open) return;
		readConfirmation.close();
		if (confirmingAccount !== (auth.viewer?.login ?? null)) return;
		const posts = [...ui.pinned, ...(ui.home?.nodes ?? discussions)];
		readState.markAllRead(posts.map(({ id, number, createdAt, updatedAt }) => ({
			id,
			createdAt,
			updatedAt,
			replyAt: auth.signedIn ? participation.replyNeededAt(number) : null
		})));
		readNotice = '';
	}

	function undoMarkAllAsRead(id: string) {
		if (readState.undoMarkAllRead(id)) {
			readNotice = 'Previous unread status restored.';
			markAllButton.focus();
		}
	}
</script>

<div class="mb-4 flex flex-wrap items-start justify-between gap-2">
	<div class="flex flex-wrap gap-1.5" role="group" aria-label="Filter discussions">
		{#each filters as option (option.id)}
			{#if !option.requiresAccount || auth.signedIn}
				{@const count = feeds[option.id].pinned.length + feeds[option.id].discussions.length}
				{@const resultLabel = `${count} ${count === 1 ? 'discussion' : 'discussions'}`}
				{@const hasMatches = option.id !== 'all' && count > 0}
				{@const known = !option.requiresAccount || participation.status === 'ready'}
				<button
					type="button"
					aria-label={option.label}
					aria-describedby={option.id === 'all' ? undefined : `${filterId}-${option.id}`}
					aria-pressed={active === option.id}
					onclick={() => selectFilter(option.id)}
					class="inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium hover:bg-fd-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring aria-pressed:border-fd-primary aria-pressed:ring-1 aria-pressed:ring-fd-primary {hasMatches
						? 'border-fd-primary/35 bg-fd-accent text-fd-accent-foreground'
						: 'border-fd-border bg-fd-card text-fd-muted-foreground'}"
				>
					{#if option.id === 'needs-reply'}<ReplyEnvelope />{/if}
					{option.label}
					{#if option.id !== 'all'}
						<span aria-hidden="true" class="min-w-5 rounded-full px-1.5 py-0.5 text-center text-xs leading-none font-semibold tabular-nums {hasMatches ? 'bg-fd-primary text-fd-primary-foreground' : 'bg-fd-muted text-fd-muted-foreground'}">
							{known ? count : count ? `${count}+` : activityPending ? '…' : '—'}
						</span>
						<span id={`${filterId}-${option.id}`} class="sr-only">
							{known ? resultLabel : count ? `At least ${resultLabel}` : activityPending ? 'Checking for discussions' : 'Count unavailable'}
						</span>
					{/if}
				</button>
			{/if}
		{/each}
	</div>
	<button
		bind:this={markAllButton}
		type="button"
		onclick={openReadConfirmation}
		aria-haspopup="dialog"
		title="Mark all discussions in the forum as read"
		class="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-fd-border bg-fd-card px-3 py-1.5 text-sm font-medium text-fd-link hover:bg-fd-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
	>
		<svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 12 4 4 7-8m-3.5 7.5L13 18l8-9" /></svg>
		Mark all as read
	</button>
</div>

<dialog
	bind:this={readConfirmation}
	aria-labelledby={`${filterId}-mark-all-title`}
	aria-describedby={`${filterId}-mark-all-description`}
	class="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md rounded-2xl border border-fd-border bg-fd-card p-5 text-fd-foreground shadow-xl backdrop:bg-black/50"
>
	<h2 id={`${filterId}-mark-all-title`} class="text-lg font-semibold">Mark all discussions as read?</h2>
	<p id={`${filterId}-mark-all-description`} class="mt-2 text-sm text-fd-muted-foreground">This clears unread counts across the forum in this browser.</p>
	<form method="dialog" onsubmit={markAllAsRead} class="mt-5 flex flex-wrap justify-end gap-2">
		<button bind:this={cancelReadButton} type="button" onclick={() => readConfirmation.close()} class="rounded-lg border border-fd-border px-4 py-2 text-sm font-medium hover:bg-fd-accent">Cancel</button>
		<button type="submit" class="rounded-lg bg-fd-primary px-4 py-2 text-sm font-semibold text-fd-primary-foreground hover:opacity-90">Mark all as read</button>
	</form>
</dialog>

<div class={undoId ? 'mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-fd-border bg-fd-accent/40 px-3 py-2 text-sm' : readNotice ? 'mb-4 text-sm text-fd-muted-foreground' : 'sr-only'}>
	<p role="status">{undoId ? 'All discussions marked as read.' : readNotice}</p>
	{#if undoId}
		<button type="button" value={undoId} onclick={(event) => undoMarkAllAsRead(event.currentTarget.value)} class="min-h-9 rounded-md px-2 font-semibold text-fd-link hover:bg-fd-accent focus-visible:outline-2 focus-visible:outline-fd-ring">Undo</button>
	{/if}
</div>

{#if pending}
	<p role="status" class="mb-3 text-sm text-fd-muted-foreground">
		Checking your discussion activity…
	</p>
{:else if accountFilter && participation.status === 'error'}
	<p role="status" class="mb-3 text-sm text-fd-muted-foreground">
		Could not load all of your discussion activity from GitHub.
		<button type="button" onclick={() => participation.setAccount(auth.viewer?.login ?? null)} class="font-medium text-fd-link hover:underline">Try again</button>
	</p>
{/if}

<PinnedList discussions={visiblePins} {showCategory} />

{#if matching.length}
	{#if visiblePins.length}
		<h2 class="mb-3 text-sm font-semibold">More discussions</h2>
	{/if}
	<div class="flex flex-col gap-2.5">
		{#each matching.slice(0, visible) as discussion (discussion.id)}
			<DiscussionRow {discussion} {showCategory} />
		{/each}
	</div>
	{#if visible < matching.length}
		<div class="mt-5 flex justify-center">
			<button
				type="button"
				onclick={() => (visible += forumConfig.content.pageSize)}
				class="rounded-lg border border-fd-border bg-fd-card px-4 py-2 text-sm font-medium hover:bg-fd-accent"
			>Load more discussions</button>
		</div>
	{/if}
{:else if !visiblePins.length && (!accountFilter || participation.status === 'ready')}
	<p class="rounded-xl border border-fd-border bg-fd-card p-5 text-fd-muted-foreground">{message}</p>
{/if}
