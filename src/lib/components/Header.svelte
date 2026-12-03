<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { forumConfig, githubForumUrl, siteLogoUrl } from '$lib/config';
	import ThemeToggle from './ThemeToggle.svelte';

	let query = $state('');

	function search(event: SubmitEvent) {
		event.preventDefault();
		const term = query.trim();
		if (term) goto(`${resolve('/search')}?q=${encodeURIComponent(term)}`);
	}
</script>

<header class="sticky top-0 z-40 border-b border-fd-border bg-fd-card/95 backdrop-blur">
	<div class="mx-auto flex h-17 max-w-[1240px] items-center gap-3 px-4 sm:px-6">
		<a href={resolve('/')} class="flex shrink-0 items-center gap-2.5 font-semibold tracking-tight">
			<img src={siteLogoUrl} alt="" width="28" height="34" class="h-9 w-8 object-contain" />
			<span>Bareboat Necessities</span>
		</a>
		<nav class="hidden items-center gap-4 pl-3 text-sm lg:flex" aria-label="Project links">
			{#each forumConfig.nav as link (link.href)}
				<a href={link.href} class="text-fd-muted-foreground hover:text-fd-link">{link.label}</a>
			{/each}
		</nav>
		<div class="ml-auto flex min-w-0 items-center gap-3">
			{#if forumConfig.features.search}
				<form onsubmit={search} role="search" class="hidden w-48 md:block xl:w-64">
					<input
						type="search"
						aria-label="Search discussions"
						bind:value={query}
						placeholder="Search discussions"
						class="w-full rounded-lg border border-fd-border bg-fd-background px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-fd-ring"
					/>
				</form>
				<a href={resolve('/search')} class="rounded-lg p-2 hover:bg-fd-accent md:hidden" aria-label="Search discussions">
					<svg class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
						<circle cx="11" cy="11" r="7" /><path d="m16 16 5 5" />
					</svg>
				</a>
			{/if}
			<ThemeToggle />
			<a href={githubForumUrl} class="hidden shrink-0 rounded-lg border border-fd-border px-3 py-2 text-sm font-medium hover:bg-fd-accent sm:inline-flex">GitHub Discussions</a>
		</div>
	</div>
</header>
