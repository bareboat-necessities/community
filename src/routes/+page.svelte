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
</script>

<svelte:head>
	<title>{forumConfig.site.name}</title>
</svelte:head>

<section
	class="community-hero flex min-h-61 items-center rounded-3xl px-6 py-8 text-white sm:min-h-68 sm:px-10 lg:px-12"
	style:--forum-hero-image={heroImageUrl ? `url("${heroImageUrl}")` : 'none'}
>
	<div class="max-w-xl">
		<h1 class="text-[clamp(2.3rem,5vw,4rem)] leading-[1.04] font-semibold tracking-[-0.055em] text-balance">Community discussions</h1>
		<p class="mt-4 max-w-md text-base leading-relaxed text-slate-100 sm:text-lg">{forumConfig.site.description}</p>
		<a
			href={auth.canSignIn ? resolve('/new') : githubNewDiscussionUrl()}
			class="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#b3eee1] px-4 py-2.5 text-sm font-semibold text-[#14352f] hover:bg-[#d1faee] focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-white"
		>
			<svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
			{auth.canSignIn ? (hasDraft ? 'Continue draft' : 'New discussion') : 'New discussion on GitHub'}
		</a>
	</div>
</section>

{#if !auth.loading && !auth.signedIn && !forumConfig.archive.enabled}
	<div class="mt-7"><SignInPrompt action="browse discussions" /></div>
{:else if ui.archiveError}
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
		<div id="discussion-feed" class="min-w-0 scroll-mt-20">
			<div class="mb-3 flex flex-wrap items-baseline justify-between gap-2">
				<h2 class="text-xl font-semibold tracking-tight sm:text-2xl">Latest discussions</h2>
				<span class="text-sm text-fd-muted-foreground">{ui.home.totalCount} {ui.home.totalCount === 1 ? 'discussion' : 'discussions'}</span>
			</div>
			<DiscussionFeed discussions={ui.home.nodes} pinned={ui.pinned} />
		</div>
	</div>
{/if}
