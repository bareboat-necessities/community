<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import DiscussionFeed from '$lib/components/DiscussionFeed.svelte';
	import Loading from '$lib/components/Loading.svelte';
	import { forumConfig, githubForumUrl } from '$lib/config';
	import { groupCategories } from '$lib/sections';
	import { loadOverview, ui } from '$lib/ui.svelte';

	const section = $derived(groupCategories(ui.categories, ui.sections).groups.find((group) => group.slug === page.params.slug));
	const topics = $derived(new Set(section?.categories.map((category) => category.slug) ?? []));
	const pins = $derived(ui.pinned.filter((post) => topics.has(post.category.slug)));
	const discussions = $derived((ui.home?.nodes ?? []).filter((post) => topics.has(post.category.slug)));
</script>

<svelte:head>
	<title>{section ? `${section.name} · ${forumConfig.site.name}` : forumConfig.site.name}</title>
</svelte:head>

{#if ui.archiveError}
	<p role="alert" class="rounded-xl border border-fd-border bg-fd-card p-4">
		Discussions could not be loaded.
		<button type="button" onclick={() => loadOverview()} class="font-medium text-fd-link hover:underline">Try again</button>
		<a href={githubForumUrl} class="ml-2 font-medium text-fd-link hover:underline">Browse on GitHub</a>
	</p>
{:else if !ui.categoriesLoaded}
	<Loading />
{:else if !section}
	<div class="rounded-xl border border-fd-border bg-fd-card p-6">
		<h1 class="text-xl font-semibold">Section not found</h1>
		<a href={resolve('/')} class="mt-2 inline-block text-sm text-fd-link hover:underline">Back to all discussions</a>
	</div>
{:else}
	<h1 class="mb-6 text-3xl font-semibold tracking-tight">{section.name}</h1>

	{#key section.slug}
		<DiscussionFeed {discussions} pinned={pins} emptyMessage="No discussions in this section yet." />
	{/key}
{/if}
