<script lang="ts">
	import { resolve } from '$app/paths';
	import { forumConfig, githubForumUrl, siteLogoUrl } from '$lib/config';
	import { auth } from '$lib/github/auth.svelte';
	import { ui } from '$lib/ui.svelte';
	import ReplyEnvelope from './ReplyEnvelope.svelte';
	import ThemeToggle from './ThemeToggle.svelte';
</script>

<header class="sticky top-0 z-40 border-b border-fd-border bg-fd-card/95 backdrop-blur">
	<div class="mx-auto flex h-17 max-w-[1240px] items-center gap-2 px-3 sm:gap-3 sm:px-6">
		<a href={resolve('/')} class="flex min-w-0 items-center gap-1.5 font-semibold tracking-tight sm:gap-2.5">
			<img src={siteLogoUrl} alt="" width="28" height="34" class="h-9 w-8 object-contain" />
			<span class="leading-tight">Bareboat Necessities</span>
		</a>
		<nav class="hidden items-center gap-4 pl-3 text-sm lg:flex" aria-label="Project links">
			{#each forumConfig.nav as link (link.href)}
				<a href={link.href} class="text-fd-muted-foreground hover:text-fd-link">{link.label}</a>
			{/each}
		</nav>
		<div class="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-3">
			{#if forumConfig.features.search}
				<form action={resolve('/search')} method="get" role="search" class="relative hidden w-48 md:block xl:w-64">
					<input
						type="search"
						name="q"
						aria-label="Search discussions"
						placeholder="Search discussions"
						required
						class="w-full rounded-lg border border-fd-border bg-fd-background py-2 pr-10 pl-3 text-sm focus-visible:outline-2 focus-visible:outline-fd-ring"
					/>
					<button type="submit" aria-label="Submit search" class="absolute inset-y-1 right-1 grid w-8 place-items-center rounded-md text-fd-muted-foreground hover:bg-fd-accent hover:text-fd-foreground">
						<svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
							<circle cx="11" cy="11" r="7" /><path d="m16 16 5 5" />
						</svg>
					</button>
				</form>
				<a href={resolve('/search')} class="rounded-lg p-2 hover:bg-fd-accent md:hidden" aria-label="Search discussions">
					<svg class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
						<circle cx="11" cy="11" r="7" /><path d="m16 16 5 5" />
					</svg>
				</a>
			{/if}
			<ThemeToggle />
			{#if auth.viewer}
				<a href={`${resolve('/')}?filter=needs-reply`} aria-label="Discussions that need your reply" title="Needs reply" class="inline-flex size-9 items-center justify-center rounded-lg border border-fd-border hover:bg-fd-accent">
					<ReplyEnvelope />
				</a>
				<button type="button" onclick={() => auth.signOut()} title={`Signed in as @${auth.viewer.login}`} class="whitespace-nowrap rounded-lg border border-fd-border px-2 py-2 text-sm font-medium hover:bg-fd-accent sm:px-3">Sign out</button>
			{:else if auth.canSignIn}
				<button type="button" aria-label="Sign in with GitHub" onclick={() => (ui.signInOpen = true)} class="whitespace-nowrap rounded-lg bg-fd-primary px-2 py-2 text-sm font-medium text-fd-primary-foreground hover:opacity-90 sm:px-3">Sign in</button>
			{:else}
				<a href={githubForumUrl} class="hidden shrink-0 rounded-lg border border-fd-border px-3 py-2 text-sm font-medium hover:bg-fd-accent sm:inline-flex">GitHub Discussions</a>
			{/if}
		</div>
	</div>
</header>
