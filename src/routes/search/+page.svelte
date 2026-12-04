<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { untrack } from 'svelte';
	import { searchArchivedDiscussions, type ArchivedSearchResult } from '$lib/archive/client';
	import DiscussionRow from '$lib/components/DiscussionRow.svelte';
	import Loading from '$lib/components/Loading.svelte';
	import SignInPrompt from '$lib/components/SignInPrompt.svelte';
	import { forumConfig, githubRepositoryDiscussionsUrl } from '$lib/config';
	import { isDeletedDiscussion } from '$lib/discussion-deletions';
	import { applyDiscussionEdit } from '$lib/discussion-edits';
	import { searchDiscussions } from '$lib/github/api';
	import { auth } from '$lib/github/auth.svelte';
	import { archiveMode, ui } from '$lib/ui.svelte';

	let result = $state<ArchivedSearchResult | null>(null);
	let loading = $state(false);
	let error = $state<string | null>(null);
	let attempts = $state(0);

	const query = $derived(page.url.searchParams.get('q')?.trim() ?? '');
	const request = $derived({ query, attempts });
	const githubSearch = $derived(`${githubRepositoryDiscussionsUrl}?${new URLSearchParams({ discussions_q: query })}`);

	function retryUnchangedSearch(event: SubmitEvent) {
		const form = event.currentTarget as HTMLFormElement;
		const term = new FormData(form).get('q');
		if ((error || result?.commentsUnavailable) && typeof term === 'string' && term.trim() === query) {
			event.preventDefault();
			attempts += 1;
		}
	}

	async function searchForum(term: string, signedIn: boolean): Promise<ArchivedSearchResult> {
		if (!forumConfig.archive.enabled) return searchDiscussions(term);

		const archived = searchArchivedDiscussions(term, untrack(() => ui.bootedFromArchive ? ui.home?.nodes : undefined));
		if (!signedIn) return archived;

		const [archive, live] = await Promise.allSettled([archived, searchDiscussions(term)]);
		if (archive.status === 'rejected') {
			if (live.status === 'rejected') throw archive.reason;
			return { ...live.value, commentsUnavailable: true };
		}
		if (live.status === 'rejected') return archive.value;

		const liveByNumber = new Map(live.value.nodes.map((post) => [post.number, post]));
		const nodes = archive.value.nodes.map((post) => {
			const current = liveByNumber.get(post.number);
			if (!current) return post;
			liveByNumber.delete(post.number);
			const archivedAt = Date.parse(post.updatedAt ?? post.createdAt);
			const liveAt = Date.parse(current.updatedAt ?? current.createdAt);
			return liveAt < archivedAt ? post : { ...post, ...current };
		});
		nodes.push(...liveByNumber.values());
		return { ...archive.value, nodes, discussionCount: nodes.length };
	}

	$effect(() => {
		const term = request.query;
		const archived = archiveMode();
		const canSearch = !auth.loading && (auth.signedIn || archived);
		result = null;
		error = null;
		loading = canSearch && !!term;
		if (!canSearch || !term) return;

		let active = true;
		const pending = searchForum(term, auth.signedIn);
		pending.then(
			(data) => {
				if (!active) return;
				const nodes = data.nodes.filter((post) => !isDeletedDiscussion(post.number)).map(applyDiscussionEdit);
				result = {
					...data,
					nodes,
					discussionCount: Math.max(nodes.length, data.discussionCount - (data.nodes.length - nodes.length))
				};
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
	<form action={resolve('/search')} method="get" onsubmit={retryUnchangedSearch} class="mb-6 flex max-w-xl gap-2" aria-label="Search discussions">
		<input
			aria-label="Search terms"
			type="search"
			name="q"
			value={query}
			placeholder="Search discussions and replies…"
			required
			class="min-w-0 flex-1 rounded-lg border border-fd-border bg-fd-card px-3 py-2 text-fd-foreground outline-none placeholder:text-fd-muted-foreground focus:ring-2 focus:ring-fd-ring"
		/>
		<button type="submit" class="rounded-lg bg-fd-primary px-4 py-2 font-medium text-fd-primary-foreground hover:opacity-90">Search</button>
	</form>

	{#if loading}
		<Loading />
	{:else if error}
		<div class="rounded-xl border border-fd-border bg-fd-card p-4">
			<p role="alert">{error}</p>
			<div class="mt-2 flex gap-4 text-sm font-medium text-fd-link">
				<button type="button" onclick={() => (attempts += 1)} class="hover:underline">Try again</button>
				<a href={githubSearch} class="hover:underline">Search on GitHub</a>
			</div>
		</div>
	{:else if result}
		{#if result.commentsUnavailable}
			<p role="status" class="mb-3 text-sm text-fd-muted-foreground">
				Search results from comments are temporarily unavailable.
				<button type="button" onclick={() => (attempts += 1)} class="font-medium text-fd-link hover:underline">Try again</button>
			</p>
		{/if}
		<p role="status" class="mb-4 text-sm text-fd-muted-foreground">
			{result.discussionCount} {result.discussionCount === 1 ? 'result' : 'results'} for
			<span class="font-medium text-fd-foreground">“{query}”</span>
		</p>
		{#if result.nodes.length === 0}
			<div class="rounded-2xl border border-dashed border-fd-border p-8 text-center text-fd-muted-foreground">
				<p>Try a different search term.</p>
				<a href={githubSearch} class="mt-2 inline-block text-sm font-medium text-fd-link hover:underline">Search on GitHub</a>
			</div>
		{:else}
			<div class="flex flex-col gap-3">
				{#each result.nodes as discussion (discussion.id)}
					<DiscussionRow {discussion} commentId={result.commentIds?.[discussion.number]} />
				{/each}
			</div>
		{/if}
	{/if}
{/if}
