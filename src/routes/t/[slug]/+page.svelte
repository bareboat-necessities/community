<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import DiscussionFeed from '$lib/components/DiscussionFeed.svelte';
	import Loading from '$lib/components/Loading.svelte';
	import { forumConfig, githubForumUrl, githubNewDiscussionUrl } from '$lib/config';
	import { auth } from '$lib/github/auth.svelte';
	import { loadOverview, ui } from '$lib/ui.svelte';

	const slug = $derived(page.params.slug ?? '');
	const category = $derived(ui.categories.find((item) => item.slug === slug));
	const nativeComposer = $derived(auth.canSignIn && !forumConfig.content.topics.githubOnly.includes(slug));
	const pins = $derived(ui.pinned.filter((post) => post.category.slug === slug));
	const discussions = $derived((ui.home?.nodes ?? []).filter((post) => post.category.slug === slug));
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

	{#key category.slug}
		<DiscussionFeed {discussions} pinned={pins} showCategory={false} emptyMessage="No discussions in this topic yet." />
	{/key}
{/if}
