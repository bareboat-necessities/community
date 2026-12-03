<script lang="ts">
	import { resolve } from '$app/paths';
	import DiscussionRow from '$lib/components/DiscussionRow.svelte';
	import Loading from '$lib/components/Loading.svelte';
	import PinnedList from '$lib/components/PinnedList.svelte';
	import Sidebar from '$lib/components/Sidebar.svelte';
	import { forumConfig, githubForumUrl, githubNewDiscussionUrl } from '$lib/config';
	import { auth } from '$lib/github/auth.svelte';
	import { loadOverview, ui } from '$lib/ui.svelte';

	let visible = $state(forumConfig.content.pageSize);
	const pinnedIds = $derived(new Set(ui.pinned.map((post) => post.id)));
	const discussions = $derived((ui.home?.nodes ?? []).filter((post) => !pinnedIds.has(post.id)));
</script>

<svelte:head>
	<title>{forumConfig.site.name}</title>
</svelte:head>

<section class="community-hero flex min-h-61 items-center rounded-3xl px-6 py-8 text-white sm:min-h-68 sm:px-10 lg:px-12">
	<div class="max-w-xl">
		<h1 class="text-[clamp(2.3rem,5vw,4rem)] leading-[1.04] font-semibold tracking-[-0.055em] text-balance">Community discussions</h1>
		<p class="mt-4 max-w-md text-base leading-relaxed text-slate-100 sm:text-lg">{forumConfig.site.description}</p>
		<a
			href={auth.canSignIn ? resolve('/new') : githubNewDiscussionUrl()}
			class="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#b3eee1] px-4 py-2.5 text-sm font-semibold text-[#14352f] hover:bg-[#d1faee] focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-white"
		>
			<svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
			{auth.canSignIn ? 'New discussion' : 'New discussion on GitHub'}
		</a>
	</div>
</section>

{#if ui.archiveError}
	<div class="mt-7 rounded-xl border border-fd-border bg-fd-card p-5">
		<p role="alert" class="font-semibold">Discussions could not be loaded.</p>
		<div class="mt-2 flex flex-wrap gap-x-4 gap-y-2">
			<button type="button" onclick={() => loadOverview()} class="text-sm font-medium text-fd-link hover:underline">Try again</button>
			<a href={githubForumUrl} class="text-sm font-medium text-fd-link hover:underline">Browse on GitHub</a>
		</div>
	</div>
{:else if !ui.home}
	<Loading />
{:else}
	<div class="mt-7 grid gap-6 lg:grid-cols-[minmax(0,1fr)_15rem] lg:items-start">
		<aside class="min-w-0 rounded-xl border border-fd-border bg-fd-card p-3 lg:order-2 lg:p-4">
			<Sidebar categories={ui.categories} sections={ui.sections} />
		</aside>
		<div class="min-w-0">
			<PinnedList discussions={ui.pinned} />
			<div class="mb-3 flex flex-wrap items-baseline justify-between gap-2">
				<h2 class="text-xl font-semibold tracking-tight sm:text-2xl">Latest discussions</h2>
				<span class="text-sm text-fd-muted-foreground">{ui.home.totalCount} {ui.home.totalCount === 1 ? 'discussion' : 'discussions'}</span>
			</div>
			{#if discussions.length}
				<div class="flex flex-col gap-2.5">
					{#each discussions.slice(0, visible) as discussion (discussion.id)}
						<DiscussionRow {discussion} />
					{/each}
				</div>
				{#if visible < discussions.length}
					<div class="mt-5 flex justify-center">
						<button
							type="button"
							onclick={() => (visible += forumConfig.content.pageSize)}
							class="rounded-lg border border-fd-border bg-fd-card px-4 py-2 text-sm font-medium hover:bg-fd-accent"
						>
							Load more discussions
						</button>
					</div>
				{/if}
			{:else if !ui.pinned.length}
				<p class="rounded-xl border border-fd-border bg-fd-card p-5 text-fd-muted-foreground">No discussions yet.</p>
			{/if}
		</div>
	</div>
{/if}
