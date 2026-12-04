<script lang="ts">
	import { resolve } from '$app/paths';
	import DiscussionFeed from '$lib/components/DiscussionFeed.svelte';
	import Loading from '$lib/components/Loading.svelte';
	import Sidebar from '$lib/components/Sidebar.svelte';
	import SignInPrompt from '$lib/components/SignInPrompt.svelte';
	import { forumConfig, githubForumUrl, githubNewDiscussionUrl, heroImageUrl } from '$lib/config';
	import { readDiscussionDraft } from '$lib/discussion-draft';
	import { auth } from '$lib/github/auth.svelte';
	import { loadOverview, ui } from '$lib/ui.svelte';
	const hasDraft = $derived(Boolean(auth.viewer && readDiscussionDraft(auth.viewer.login)));
	const requiresSignIn = $derived(!auth.loading && !auth.signedIn && !forumConfig.archive.enabled);
	const showTopics = $derived(Boolean(ui.home && !requiresSignIn && !ui.archiveError && ui.categories.length));
</script>

<svelte:head>
	<title>{forumConfig.site.name}</title>
</svelte:head>

<div class="grid gap-6 lg:items-start {showTopics ? 'lg:grid-cols-[minmax(0,1fr)_15rem]' : ''}">
	<section id="discussion-feed" aria-labelledby="latest-discussions" class="min-w-0 scroll-mt-20">
		<div class="mb-4 flex flex-wrap items-center justify-between gap-3">
			<div>
				<h1 id="latest-discussions" class="text-xl font-semibold tracking-tight sm:text-2xl">Latest discussions</h1>
				{#if ui.home && !requiresSignIn && !ui.archiveError}
					<p class="mt-0.5 text-sm text-fd-muted-foreground">{ui.home.totalCount} {ui.home.totalCount === 1 ? 'discussion' : 'discussions'}</p>
				{/if}
			</div>
			<a
				href={auth.canSignIn ? resolve('/new') : githubNewDiscussionUrl()}
				class="inline-flex min-h-10 items-center gap-2 rounded-lg bg-fd-primary px-4 py-2 text-sm font-semibold text-fd-primary-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
			>
				<svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
				{auth.canSignIn ? (hasDraft ? 'Continue draft' : 'New discussion') : 'New discussion on GitHub'}
			</a>
		</div>
		{#if requiresSignIn}
			<SignInPrompt action="browse discussions" />
		{:else if ui.archiveError}
			<div class="rounded-xl border border-fd-border bg-fd-card p-5">
				<p role="alert" class="font-semibold">Discussions could not be loaded.</p>
				<div class="mt-2 flex flex-wrap gap-x-4 gap-y-2">
					<button type="button" onclick={() => loadOverview()} class="text-sm font-medium text-fd-link hover:underline">Try again</button>
					<a href={githubForumUrl} class="text-sm font-medium text-fd-link hover:underline">Browse on GitHub</a>
				</div>
			</div>
		{:else if !ui.home}
			<Loading />
		{:else}
			{#if showTopics}
				<details class="mb-4 rounded-xl border border-fd-border bg-fd-card px-3 py-2 lg:hidden">
					<summary class="cursor-pointer text-sm font-medium">{ui.sections.length ? 'Browse sections and topics' : 'Browse topics'}</summary>
					<div class="pt-2"><Sidebar categories={ui.categories} sections={ui.sections} /></div>
				</details>
			{/if}
			<DiscussionFeed discussions={ui.home.nodes} pinned={ui.pinned} />
		{/if}
	</section>
	{#if showTopics}
		<aside class="hidden min-w-0 rounded-xl border border-fd-border bg-fd-card p-4 lg:block">
			<Sidebar categories={ui.categories} sections={ui.sections} />
		</aside>
	{/if}
</div>

<section
	class="community-hero mt-7 flex min-h-36 items-center rounded-3xl px-6 py-8 text-white sm:px-10 lg:px-12"
	style:--forum-hero-image={heroImageUrl ? `url("${heroImageUrl}")` : 'none'}
>
	<div class="max-w-xl">
		<h2 class="text-2xl leading-tight font-semibold tracking-tight text-balance sm:text-3xl">Community discussions</h2>
		<p class="mt-2 max-w-md text-base leading-relaxed text-slate-100">{forumConfig.site.description}</p>
	</div>
</section>
