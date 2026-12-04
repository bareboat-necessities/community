<script lang="ts">
	import './layout.css';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onMount, untrack } from 'svelte';
	import Header from '$lib/components/Header.svelte';
	import Sidebar from '$lib/components/Sidebar.svelte';
	import SignInDialog from '$lib/components/SignInDialog.svelte';
	import { forumConfig, githubForumUrl, projectHomeUrl, siteLogoUrl, themeCss } from '$lib/config';
	import { auth } from '$lib/github/auth.svelte';
	import { participation } from '$lib/participation.svelte';
	import { readState } from '$lib/read-state.svelte';
	import { loadOverview, refreshAfterPinManagementVisit, ui } from '$lib/ui.svelte';

	let { children } = $props();
	const home = $derived(page.route.id === '/');

	onMount(() => { void auth.init(); });

	function refreshWhenVisible() {
		if (document.visibilityState !== 'visible') return;
		void refreshAfterPinManagementVisit();
		participation.refresh();
	}

	$effect(() => {
		if (auth.loading) return;
		const account = auth.viewer?.login;
		untrack(() => {
			readState.setAccount(account ?? null);
			void participation.setAccount(account ?? null);
			if (!account) ui.signInOpen = false;
			void loadOverview();
		});
	});
</script>

<svelte:window onstorage={(event) => readState.syncStorage(event)} onfocus={refreshWhenVisible} />
<svelte:document onvisibilitychange={refreshWhenVisible} />

<svelte:head>
	<link rel="icon" href={siteLogoUrl} />
	<meta name="description" content={forumConfig.site.description} />
	<meta name="referrer" content="strict-origin-when-cross-origin" />
	<title>{forumConfig.site.name}</title>
	{#if themeCss}
		{@html `<style>${themeCss}</style>`}
	{/if}
</svelte:head>

<a href="#main" class="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-fd-card focus:p-3">Skip to discussions</a>
<Header />
{#if auth.canSignIn}
	<SignInDialog />
{/if}

<div class="mx-auto flex w-full max-w-[1240px] flex-1 gap-8 px-4 sm:px-6">
	{#if !home && ui.categories.length}
		<aside class="sticky top-17 hidden h-[calc(100dvh-4.25rem)] w-48 shrink-0 overflow-y-auto py-8 lg:block">
			<Sidebar categories={ui.categories} sections={ui.sections} />
		</aside>
	{/if}
	<main id="main" tabindex="-1" class="min-w-0 flex-1 py-6 sm:py-8">
		{#if !home}
			<div class="mb-4 space-y-2 lg:hidden">
				<a href={resolve('/')} class="inline-block text-sm font-medium text-fd-link hover:underline">All discussions</a>
				{#if ui.categories.length}
					{#key page.url.pathname}
						<details class="rounded-lg border border-fd-border bg-fd-card px-3 py-2">
							<summary class="cursor-pointer text-sm font-medium">{ui.sections.length ? 'Browse sections and topics' : 'Browse topics'}</summary>
							<div class="pt-2">
								<Sidebar categories={ui.categories} sections={ui.sections} showHome={false} />
							</div>
						</details>
					{/key}
				{/if}
			</div>
		{/if}
		{@render children()}
	</main>
</div>

<footer class="border-t border-fd-border bg-fd-card">
	<div class="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-6 text-sm text-fd-muted-foreground sm:px-6">
		<a href={projectHomeUrl} class="font-medium hover:text-fd-link">{forumConfig.site.footer}</a>
		<span class="flex flex-wrap gap-x-4 gap-y-2">
			{#if ui.archivedAt}
				<span>Synced <time datetime={ui.archivedAt}>{new Date(ui.archivedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}</time></span>
			{/if}
			<a href={githubForumUrl} class="hover:text-fd-link">Browse on GitHub</a>
			<a href="https://github.com/bareboat-necessities/community" class="hover:text-fd-link">Site source</a>
		</span>
	</div>
</footer>
