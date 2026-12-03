<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { searchArchivedDiscussions } from '$lib/archive/client';
	import DiscussionRow from '$lib/components/DiscussionRow.svelte';
	import Loading from '$lib/components/Loading.svelte';
	import SignInPrompt from '$lib/components/SignInPrompt.svelte';
	import { forumConfig } from '$lib/config';
	import { searchDiscussions } from '$lib/github/api';
	import { auth } from '$lib/github/auth.svelte';
	import type { SearchResult } from '$lib/github/types';
	import { archiveMode } from '$lib/ui.svelte';

	let result = $state<SearchResult | null>(null);
	let loading = $state(false);
	let error = $state<string | null>(null);

	const query = $derived(page.url.searchParams.get('q')?.trim() ?? '');

	$effect(() => {
		const term = query;
		const archived = archiveMode();
		const canSearch = !auth.loading && (auth.signedIn || archived);
		result = null;
		error = null;
		loading = canSearch && !!term;
		if (!canSearch || !term) return;

		let active = true;
		const search = archived ? searchArchivedDiscussions : searchDiscussions;
		search(term).then(
			(data) => {
				if (!active) return;
				result = data;
				loading = false;
			},
			(err: unknown) => {
				if (!active) return;
				error = err instanceof Error ? err.message : 'Search failed.';
				loading = false;
			}
		);
		return () => { active = false; };
	});
</script>

<svelte:head>
	<title>Search — {forumConfig.site.name}</title>
</svelte:head>

{#if auth.loading}
	<Loading />
{:else if !auth.signedIn && !archiveMode()}
	<SignInPrompt />
{:else}
	<h1 class="mb-4 text-2xl font-bold tracking-tight">Search discussions</h1>
	<form action={resolve('/search')} method="get" class="mb-6 flex max-w-xl gap-2" aria-label="Search discussions">
		<input
			aria-label="Search terms"
			type="search"
			name="q"
			value={query}
			placeholder="Search discussions…"
			required
			class="min-w-0 flex-1 rounded-lg border border-fd-border bg-fd-card px-3 py-2 text-fd-foreground outline-none placeholder:text-fd-muted-foreground focus:ring-2 focus:ring-fd-ring"
		/>
		<button type="submit" class="rounded-lg bg-fd-primary px-4 py-2 font-medium text-fd-primary-foreground hover:opacity-90">Search</button>
	</form>

	{#if loading}
		<Loading />
	{:else if error}
		<p role="alert" class="rounded-xl border border-red-500/30 bg-red-500/5 p-4 text-sm text-red-500">{error}</p>
	{:else if result}
		<p role="status" class="mb-4 text-sm text-fd-muted-foreground">
			{result.discussionCount} {result.discussionCount === 1 ? 'result' : 'results'} for
			<span class="font-medium text-fd-foreground">“{query}”</span>
		</p>
		{#if result.nodes.length === 0}
			<div class="rounded-2xl border border-dashed border-fd-border p-8 text-center text-fd-muted-foreground">
				Try a different search term.
			</div>
		{:else}
			<div class="flex flex-col gap-3">
				{#each result.nodes as discussion (discussion.id)}
					<DiscussionRow {discussion} />
				{/each}
			</div>
		{/if}
	{/if}
{/if}
