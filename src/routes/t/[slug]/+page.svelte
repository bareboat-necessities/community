<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import DiscussionRow from '$lib/components/DiscussionRow.svelte';
	import Loading from '$lib/components/Loading.svelte';
	import PinnedList from '$lib/components/PinnedList.svelte';
	import { forumConfig, githubForumUrl, githubNewDiscussionUrl } from '$lib/config';
	import { auth } from '$lib/github/auth.svelte';
	import { loadOverview, ui } from '$lib/ui.svelte';

	const slug = $derived(page.params.slug);
	const category = $derived(ui.categories.find((item) => item.slug === slug));
	const nativeComposer = $derived(auth.canSignIn && slug !== 'polls');
	const pins = $derived(ui.pinned.filter((post) => post.category.slug === slug));
	const pinnedIds = $derived(new Set(pins.map((post) => post.id)));
	const discussions = $derived(
		(ui.home?.nodes ?? []).filter((post) => post.category.slug === slug && !pinnedIds.has(post.id))
	);
	let pagination = $state({ slug: '', count: forumConfig.content.pageSize });
	const visible = $derived(pagination.slug === slug ? pagination.count : forumConfig.content.pageSize);
</script>

<svelte:head>
	<title>{category ? `${category.name} · ${forumConfig.site.name}` : forumConfig.site.name}</title>
</svelte:head>

{#if ui.archiveError}
	<p role="alert" class="rounded-xl border border-fd-border bg-fd-card p-4">
		Discussions could not be loaded.
		<button type="button" onclick={() => loadOverview()} class="font-medium text-fd-link hover:underline">Try again</button>
		<a href={githubForumUrl} class="ml-2 font-medium text-fd-link hover:underline">Browse on GitHub</a>
	</p>
{:else if !ui.categoriesLoaded}
	<Loading />
{:else if !category}
	<div class="rounded-xl border border-fd-border bg-fd-card p-6">
		<h1 class="text-xl font-semibold">Topic not found</h1>
		<a href={resolve('/')} class="mt-2 inline-block text-sm text-fd-link hover:underline">Back to all discussions</a>
	</div>
{:else}
	<div class="mb-6 flex flex-wrap items-start justify-between gap-4">
		<div>
			<h1 class="flex items-center gap-2.5 text-3xl font-semibold tracking-tight">
				<span aria-hidden="true">{@html category.emojiHTML}</span>
				{category.name}
			</h1>
			{#if category.description}
				<p class="mt-1 text-fd-muted-foreground">{category.description}</p>
			{/if}
		</div>
		<a href={nativeComposer ? `${resolve('/new')}?${new URLSearchParams({ topic: category.slug })}` : githubNewDiscussionUrl(category.slug)} class="rounded-lg bg-fd-primary px-4 py-2 text-sm font-medium text-fd-primary-foreground hover:opacity-90">
			{nativeComposer ? 'New discussion' : 'New discussion on GitHub'}
		</a>
	</div>

	<PinnedList discussions={pins} showCategory={false} />

	{#if discussions.length}
		<div class="flex flex-col gap-2.5">
			{#each discussions.slice(0, visible) as discussion (discussion.id)}
				<DiscussionRow {discussion} showCategory={false} />
			{/each}
		</div>
		{#if visible < discussions.length}
			<div class="mt-5 flex justify-center">
				<button
					type="button"
					onclick={() => (pagination = { slug: category.slug, count: visible + forumConfig.content.pageSize })}
					class="rounded-lg border border-fd-border bg-fd-card px-4 py-2 text-sm font-medium hover:bg-fd-accent"
				>
					Load more discussions
				</button>
			</div>
		{/if}
	{:else if !pins.length}
		<p class="rounded-xl border border-fd-border bg-fd-card p-5 text-fd-muted-foreground">No discussions in this topic yet.</p>
	{/if}
{/if}
