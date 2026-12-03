<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { forumConfig } from '$lib/config';
	import { auth } from '$lib/github/auth.svelte';
	import type { DiscussionListItem } from '$lib/github/types';
	import { participation } from '$lib/participation.svelte';
	import { readState } from '$lib/read-state.svelte';
	import DiscussionRow from './DiscussionRow.svelte';
	import PinnedList from './PinnedList.svelte';

	let {
		discussions,
		pinned,
		showCategory = true,
		emptyMessage = 'No discussions yet.'
	}: { discussions: DiscussionListItem[]; pinned: DiscussionListItem[]; showCategory?: boolean; emptyMessage?: string } = $props();

	const filters = [
		{ id: 'all', label: 'All', requiresAccount: false },
		{ id: 'unread', label: 'Unread', requiresAccount: false },
		{ id: 'read', label: 'Read', requiresAccount: false },
		{ id: 'participating', label: 'Participating', requiresAccount: true },
		{ id: 'mentioned', label: 'Mentioned', requiresAccount: true }
	] as const;
	type Filter = (typeof filters)[number]['id'];
	let visible = $state(forumConfig.content.pageSize);
	const filter = $derived(filters.find(({ id }) => id === page.url.searchParams.get('filter')) ?? filters[0]);
	const active = $derived(!auth.signedIn && filter.requiresAccount ? 'all' : filter.id);
	const accountFilter = $derived(active === 'participating' || active === 'mentioned');
	const pending = $derived(accountFilter && participation.status === 'loading');
	const pinnedIds = $derived(new Set(pinned.map(({ id }) => id)));
	const visiblePins = $derived(pinned.filter(matches));
	const matching = $derived(discussions.filter((discussion) => !pinnedIds.has(discussion.id) && matches(discussion)));
	const message = $derived({
		all: emptyMessage,
		unread: 'No unread discussions.',
		read: 'No discussions read yet.',
		participating: 'No discussions you’ve participated in here.',
		mentioned: 'No discussions mention you here.'
	}[active]);

	function matches(discussion: DiscussionListItem) {
		switch (active) {
			case 'unread': return readState.isUnread(discussion);
			case 'read': return !readState.isUnread(discussion);
			case 'participating': return participation.isParticipating(discussion);
			case 'mentioned': return participation.isMentioned(discussion);
			default: return true;
		}
	}

	function selectFilter(next: Filter) {
		const url = new URL(page.url);
		if (next === 'all') url.searchParams.delete('filter');
		else url.searchParams.set('filter', next);
		visible = forumConfig.content.pageSize;
		void goto(url, { replaceState: true, noScroll: true, keepFocus: true });
	}
</script>

<div class="mb-4 flex flex-wrap gap-1.5" role="group" aria-label="Filter discussions">
	{#each filters as option (option.id)}
		{#if !option.requiresAccount || auth.signedIn}
			<button
				type="button"
				aria-pressed={active === option.id}
				onclick={() => selectFilter(option.id)}
				class="min-h-9 rounded-lg border px-3 py-1.5 text-sm font-medium hover:bg-fd-accent {active === option.id
					? 'border-fd-primary/45 bg-fd-accent text-fd-accent-foreground'
					: 'border-fd-border bg-fd-card text-fd-muted-foreground'}"
			>{option.label}</button>
		{/if}
	{/each}
</div>

{#if pending}
	<p role="status" class="mb-3 text-sm text-fd-muted-foreground">
		{active === 'mentioned' ? 'Checking your mentions…' : 'Checking your discussions and replies…'}
	</p>
{:else if accountFilter && participation.status === 'error'}
	<p role="status" class="mb-3 text-sm text-fd-muted-foreground">
		{active === 'mentioned' ? 'Could not load all of your mentions from GitHub.' : 'Could not load all of your participation from GitHub.'}
		<button type="button" onclick={() => participation.setAccount(auth.viewer?.login ?? null)} class="font-medium text-fd-link hover:underline">Try again</button>
	</p>
{/if}

<PinnedList discussions={visiblePins} {showCategory} />

{#if matching.length}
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
{:else if !visiblePins.length && !pending}
	<p class="rounded-xl border border-fd-border bg-fd-card p-5 text-fd-muted-foreground">{message}</p>
{/if}
