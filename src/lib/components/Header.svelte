<script lang="ts">
	import { resolve } from '$app/paths';
	import { configIncomplete, forumConfig, githubForumUrl, siteLogoUrl } from '$lib/config';
	import { auth } from '$lib/github/auth.svelte';
	import { participation } from '$lib/participation.svelte';
	import { readState } from '$lib/read-state.svelte';
	import { ui } from '$lib/ui.svelte';
	import ReplyEnvelope from './ReplyEnvelope.svelte';
	import ThemeToggle from './ThemeToggle.svelte';

	const replyInboxHref = $derived(`${resolve('/')}?filter=needs-reply#discussion-feed`);
	const inboxButton = 'inline-flex h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-lg border px-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring';
	const inbox = $derived.by(() => {
		let total = 0;
		let unread = 0;
		if (auth.signedIn) {
			const seen = new Set<number>();
			for (const post of [...ui.pinned, ...(ui.home?.nodes ?? [])]) {
				if (seen.has(post.number)) continue;
				seen.add(post.number);
				const incoming = participation.replyNeededAt(post.number);
				if (incoming === null) continue;
				total++;
				if (readState.isRevisionUnread(post.id, incoming)) unread++;
			}
		}
		return { total, unread };
	});

	function signInForReplies() {
		ui.signInReturnTo = new URL(replyInboxHref, location.href).href;
		ui.signInOpen = true;
	}
</script>

<header class="sticky top-0 z-40 border-b border-fd-border bg-fd-card/95 backdrop-blur">
	<div class="mx-auto flex h-17 max-w-[1240px] items-center gap-2 px-3 sm:gap-3 sm:px-6">
		<a href={resolve('/')} class="flex min-w-0 items-center gap-1.5 text-xs font-semibold tracking-tight sm:gap-2.5 sm:text-base">
			{#if forumConfig.site.logo && !forumConfig.site.logoUrl}
				<span aria-hidden="true" class="w-8 shrink-0 text-center text-xl">{forumConfig.site.logo}</span>
			{:else}
				<img src={siteLogoUrl} alt="" width="28" height="34" class="h-9 w-8 shrink-0 object-contain" />
			{/if}
			<span class="line-clamp-2 min-w-0 leading-tight wrap-anywhere">{forumConfig.site.headerName || forumConfig.site.name}</span>
		</a>
		<nav class="hidden items-center gap-4 pl-3 text-sm lg:flex" aria-label="Project links">
			{#each forumConfig.nav as link (link.href)}
				<a href={link.href} target={link.external ? '_blank' : undefined} rel={link.external ? 'noopener noreferrer' : undefined} class="text-fd-muted-foreground hover:text-fd-link">{link.label}</a>
			{/each}
		</nav>
		<div class="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-3">
			{#if !configIncomplete && forumConfig.features.search}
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
			{#if auth.viewer}
				<a
					href={replyInboxHref}
					aria-label="Discussions awaiting your reply"
					aria-describedby="reply-inbox-status"
					title="Awaiting reply"
					class="{inboxButton} {inbox.unread ? 'border-fd-primary bg-fd-primary text-fd-primary-foreground hover:opacity-90' : 'border-fd-border text-fd-primary hover:bg-fd-accent'}"
				>
					<ReplyEnvelope unread={inbox.unread > 0} large />
					<span class="hidden xl:inline">Awaiting reply</span>
					{#if inbox.unread}
						<span aria-hidden="true" class="min-w-4 rounded-full bg-fd-primary-foreground px-1 text-center text-xs leading-4 text-fd-primary">{inbox.unread > 99 ? '99+' : inbox.unread}</span>
					{/if}
				</a>
				<span id="reply-inbox-status" class="sr-only">
					{#if inbox.total || participation.status === 'ready'}
						{inbox.total} {inbox.total === 1 ? 'discussion' : 'discussions'} awaiting your reply. {inbox.unread} unread.
					{/if}
					{#if participation.status === 'loading' || participation.status === 'idle'}Checking discussion activity.{/if}
					{#if participation.status === 'error'}Could not check all discussion activity.{/if}
				</span>
			{:else if !configIncomplete && auth.canSignIn}
				<button
					type="button"
					aria-label="Discussions awaiting your reply"
					aria-haspopup="dialog"
					title="Sign in to see discussions awaiting your reply"
					class="{inboxButton} border-fd-border text-fd-primary hover:bg-fd-accent"
					onclick={signInForReplies}
				>
					<ReplyEnvelope large />
					<span class="hidden xl:inline">Awaiting reply</span>
				</button>
			{/if}
			<ThemeToggle />
			{#if auth.viewer}
				<button type="button" onclick={() => auth.signOut()} title={`Signed in as @${auth.viewer.login}`} class="whitespace-nowrap rounded-lg border border-fd-border px-2 py-2 text-sm font-medium hover:bg-fd-accent sm:px-3">Sign out</button>
			{:else if !configIncomplete && auth.canSignIn}
				<button type="button" aria-label="Sign in with GitHub" onclick={() => (ui.signInOpen = true)} class="whitespace-nowrap rounded-lg bg-fd-primary px-2 py-2 text-sm font-medium text-fd-primary-foreground hover:opacity-90 sm:px-3">Sign in</button>
			{:else if !configIncomplete}
				<a href={githubForumUrl} class="hidden shrink-0 rounded-lg border border-fd-border px-3 py-2 text-sm font-medium hover:bg-fd-accent sm:inline-flex">GitHub Discussions</a>
			{/if}
		</div>
	</div>
</header>
