<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { listReactionActors } from '$lib/github/api';
	import { auth } from '$lib/github/auth.svelte';
	import type { Actor, ReactionContent, ReactionGroup } from '$lib/github/types';

	let { subjectId, groups, emoji }: {
		subjectId: string;
		groups: ReactionGroup[];
		emoji: Record<ReactionContent, string>;
	} = $props();

	const labels: Record<ReactionContent, string> = {
		THUMBS_UP: 'Thumbs up',
		THUMBS_DOWN: 'Thumbs down',
		LAUGH: 'Laugh',
		HOORAY: 'Hooray',
		CONFUSED: 'Confused',
		HEART: 'Heart',
		ROCKET: 'Rocket',
		EYES: 'Eyes'
	};
	const titleId = $props.id();
	let openButton: HTMLButtonElement;
	let dialog: HTMLDialogElement;
	let closeButton: HTMLButtonElement;
	let loadMoreButton = $state<HTMLButtonElement>();
	let actorList = $state<HTMLUListElement>();
	let selected = $state<ReactionContent | null>(null);
	let actors = $state<Actor[]>([]);
	let nextCursor = $state<string | null>(null);
	let loading = $state(false);
	let failed = $state(false);
	let requestId = 0;

	function open() {
		if (dialog.open || !groups.length) return;
		dialog.showModal();
		closeButton.focus();
		select(groups[0].content);
	}

	function select(content: ReactionContent) {
		selected = content;
		actors = [];
		nextCursor = null;
		failed = false;
		void load(content, null);
	}

	async function load(content: ReactionContent, after: string | null) {
		const token = auth.token;
		const request = ++requestId;
		const current = () => request === requestId && auth.token === token && dialog?.open;
		loading = true;
		try {
			const page = await listReactionActors(subjectId, content, after);
			if (!current()) return;
			const { endCursor, hasNextPage } = page.pageInfo;
			if (hasNextPage && (!endCursor || endCursor === after)) {
				failed = true;
				return;
			}
			const moveFocus = document.activeElement === loadMoreButton;
			const previousCount = actors.length;
			const seen = new Set(actors.map((actor) => actor.login));
			for (const actor of page.actors) {
				if (seen.has(actor.login)) continue;
				seen.add(actor.login);
				actors.push(actor);
			}
			nextCursor = hasNextPage ? endCursor : null;
			failed = false;
			if (moveFocus) {
				await tick();
				if (!current()) return;
				const newActor = actorList?.querySelectorAll('a')[previousCount];
				if (newActor) newActor.focus();
				else if (!nextCursor) closeButton.focus();
			}
		} catch {
			if (current()) failed = true;
		} finally {
			if (current()) loading = false;
		}
	}

	function close() {
		if (dialog?.open) return;
		requestId++;
		selected = null;
		actors = [];
		nextCursor = null;
		loading = false;
		failed = false;
		openButton?.focus();
	}

	$effect(() => {
		if (selected && groups.length && dialog?.open && !groups.some((group) => group.content === selected)) {
			untrack(() => select(groups[0].content));
		}
	});

	onDestroy(() => { requestId++; });
</script>

<button
	bind:this={openButton}
	type="button"
	aria-haspopup="dialog"
	onclick={open}
	class="min-h-9 rounded-md px-2 text-xs font-semibold text-fd-link hover:bg-fd-accent focus-visible:outline-2 focus-visible:outline-fd-ring"
>View reactions</button>

<dialog
	bind:this={dialog}
	aria-labelledby={titleId}
	onclose={close}
	class="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl border border-fd-border bg-fd-card p-4 text-fd-foreground shadow-xl backdrop:bg-black/50 sm:p-5"
>
	<div class="flex items-center justify-between gap-3">
		<h2 id={titleId} class="text-lg font-semibold">Who reacted</h2>
		<button
			bind:this={closeButton}
			type="button"
			onclick={() => dialog.close()}
			class="min-h-9 rounded-lg border border-fd-border px-3 text-sm font-medium hover:bg-fd-accent focus-visible:outline-2 focus-visible:outline-fd-ring"
		>Close</button>
	</div>
	<div role="group" aria-label="Reaction types" class="mt-3 flex flex-wrap gap-2">
		{#each groups as group (group.content)}
			{@const count = group.reactors.totalCount}
			<button
				type="button"
				aria-label={`${labels[group.content]}, ${count} ${count === 1 ? 'reaction' : 'reactions'}`}
				aria-pressed={group.content === selected}
				onclick={() => { if (selected !== group.content) select(group.content); }}
				class="inline-flex min-h-9 min-w-12 items-center justify-center gap-1.5 rounded-full border px-2.5 text-sm font-medium hover:bg-fd-accent focus-visible:outline-2 focus-visible:outline-fd-ring {group.content === selected ? 'border-fd-ring bg-fd-accent' : 'border-fd-border'}"
			><span aria-hidden="true">{emoji[group.content]}</span>{count}</button>
		{/each}
	</div>

	{#if actors.length}
		<ul bind:this={actorList} class="mt-3 divide-y divide-fd-border">
			{#each actors as actor (actor.login)}
				<li>
					<a href={actor.url} target="_blank" rel="noreferrer" class="flex min-h-10 w-fit max-w-full items-center gap-2 rounded-sm py-2 text-sm font-medium break-all text-fd-link hover:underline focus-visible:outline-2 focus-visible:outline-fd-ring">
						{#if actor.avatarUrl}
							<img src={actor.avatarUrl} alt="" width="24" height="24" class="size-6 shrink-0 rounded-full" loading="lazy" />
						{/if}
						@{actor.login}
					</a>
				</li>
			{/each}
		</ul>
	{/if}
	{#if loading}
		<p role="status" class="mt-3 text-sm text-fd-muted-foreground">Loading reactions…</p>
	{:else if failed}
		<p role="alert" class="mt-3 text-sm text-fd-muted-foreground">Could not load reactions from GitHub.</p>
	{:else if selected && !actors.length}
		<p role="status" class="mt-3 text-sm text-fd-muted-foreground">{nextCursor ? 'No users on this page.' : 'GitHub returned no users for this reaction.'}</p>
	{/if}
	{#if selected && (nextCursor || failed)}
		<button
			bind:this={loadMoreButton}
			type="button"
			aria-disabled={loading}
			onclick={() => { if (selected && !loading) void load(selected, nextCursor); }}
			class="mt-3 min-h-9 rounded-lg border border-fd-border px-3 text-sm font-medium hover:bg-fd-accent focus-visible:outline-2 focus-visible:outline-fd-ring aria-disabled:opacity-60"
		>{failed ? 'Try again' : 'Load more'}</button>
	{/if}
</dialog>
