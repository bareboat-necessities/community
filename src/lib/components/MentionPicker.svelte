<script lang="ts">
	import { untrack } from 'svelte';
	import { searchMentionUsers } from '$lib/github/api';
	import { auth } from '$lib/github/auth.svelte';
	import type { Actor } from '$lib/github/types';

	type Person = Actor & { name?: string | null };
	let {
		people,
		initialQuery = '',
		onselect,
		onclose,
		loadingParticipants = false,
		retryParticipants
	}: {
		people: readonly Actor[];
		initialQuery?: string;
		onselect: (login: string) => void;
		onclose: () => void;
		loadingParticipants?: boolean;
		retryParticipants?: () => void;
	} = $props();

	let input: HTMLInputElement;
	let query = $state(untrack(() => initialQuery));
	let lookup = $state<{ term: string; token: string; status: 'loading' | 'ready' | 'error'; users: Person[] } | null>(null);
	const term = $derived(query.trim().replace(/^@/, '').toLowerCase());
	const participants = $derived.by(() => {
		const byLogin = new Map<string, Actor>();
		for (const person of people) {
			const login = person.login.toLowerCase();
			if (!byLogin.has(login)) byLogin.set(login, person);
		}
		return byLogin;
	});
	const matchingParticipants = $derived([...participants].filter(([login]) => login.includes(term)).map(([, person]) => person));
	const currentLookup = $derived(lookup?.term === term && lookup.token === auth.token ? lookup : null);
	const otherUsers = $derived.by(() => {
		const seen = new Set(participants.keys());
		return (currentLookup?.users ?? []).filter((person) => {
			const login = person.login.toLowerCase();
			if (seen.has(login)) return false;
			seen.add(login);
			return true;
		});
	});
	const manualLogin = $derived(
		/^(?=.{1,39}$)[a-z0-9]+(?:-[a-z0-9]+)*$/.test(term) &&
		!participants.has(term) && !otherUsers.some((person) => person.login.toLowerCase() === term) ? term : null
	);
	const buttonStyle = 'rounded-md border border-fd-border bg-fd-card text-fd-foreground hover:border-fd-primary/50 hover:bg-fd-accent focus-visible:outline-2 focus-visible:outline-fd-ring';

	$effect(() => {
		const token = auth.token;
		const requestedTerm = term;
		if (!token || !/^[a-z0-9][a-z0-9-]{1,38}$/.test(requestedTerm)) {
			lookup = null;
			return;
		}
		lookup = { term: requestedTerm, token, status: 'loading', users: [] };

		let active = true;
		const timer = setTimeout(async () => {
			const isCurrent = () => active && term === requestedTerm && auth.token === token;
			try {
				const users = await searchMentionUsers(requestedTerm);
				if (isCurrent()) lookup = { term: requestedTerm, token, status: 'ready', users };
			} catch {
				if (isCurrent()) lookup = { term: requestedTerm, token, status: 'error', users: [] };
			}
		}, 250);
		return () => {
			active = false;
			clearTimeout(timer);
		};
	});

	export function focus() {
		input.focus();
	}

	function closeOnEscape(event: KeyboardEvent) {
		if (event.key !== 'Escape' || event.isComposing) return;
		event.preventDefault();
		event.stopPropagation();
		onclose();
	}

	function onSearchKeydown(event: KeyboardEvent) {
		closeOnEscape(event);
		if (event.key !== 'Enter' || event.isComposing) return;
		event.preventDefault();
		const login = matchingParticipants[0]?.login ?? otherUsers[0]?.login ?? manualLogin;
		if (login) onselect(login);
	}
</script>

{#snippet options(users: readonly Person[], label: string)}
	<div role="group" aria-label={label} class="space-y-1 p-1.5">
		<p class="px-2 py-1 text-xs font-semibold text-fd-muted-foreground">{label}</p>
		{#each users as person (person.login.toLowerCase())}
			<button
				type="button"
				aria-label={`@${person.login}`}
				class="flex min-h-10 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-fd-accent focus-visible:outline-2 focus-visible:outline-fd-ring"
				onclick={() => onselect(person.login)}
				onkeydown={closeOnEscape}
			>
				{#if person.avatarUrl}
					<img src={person.avatarUrl} alt="" width="22" height="22" class="size-[22px] shrink-0 rounded-full" loading="lazy" />
				{/if}
				<span class="min-w-0">
					<span class="block truncate font-semibold">@{person.login}</span>
					{#if person.name && person.name.toLowerCase() !== person.login.toLowerCase()}
						<span class="block truncate text-xs text-fd-muted-foreground">{person.name}</span>
					{/if}
				</span>
			</button>
		{/each}
	</div>
{/snippet}

<div class="border-b border-fd-border bg-fd-muted/40 p-2.5" role="group" aria-label="Mention people">
	<div class="mb-2 flex items-center gap-2">
		<input
			bind:this={input}
			bind:value={query}
			type="search"
			aria-label="Search people"
			placeholder="Search people"
			autocomplete="off"
			class="min-h-10 min-w-0 flex-1 rounded-lg border border-fd-border bg-fd-card px-3 text-base sm:text-sm"
			onkeydown={onSearchKeydown}
		/>
		<button type="button" onclick={onclose} onkeydown={closeOnEscape} class="{buttonStyle} min-h-10 shrink-0 px-2.5 text-sm font-medium">Close picker</button>
	</div>
	{#if matchingParticipants.length || otherUsers.length}
		<div class="max-h-60 divide-y divide-fd-border overflow-y-auto overscroll-contain rounded-lg border border-fd-border bg-fd-card">
			{#if matchingParticipants.length}{@render options(matchingParticipants, 'Discussion participants')}{/if}
			{#if otherUsers.length}{@render options(otherUsers, 'Other GitHub users')}{/if}
		</div>
	{:else if !loadingParticipants && !retryParticipants && (!currentLookup || currentLookup.status === 'ready')}
		<p role="status" class="px-1 py-2 text-sm text-fd-muted-foreground">{term ? 'No matching people.' : 'No discussion participants found.'}</p>
	{/if}
	{#if loadingParticipants}
		<p role="status" class="px-1 py-1 text-sm text-fd-muted-foreground">Loading more discussion participants…</p>
	{:else if retryParticipants}
		<p role="status" class="px-1 py-1 text-sm text-fd-muted-foreground">
			Some discussion participants could not load.
			<button type="button" onclick={retryParticipants} onkeydown={closeOnEscape} class="font-medium text-fd-link hover:underline">Try again</button>
		</p>
	{/if}
	{#if currentLookup?.status === 'loading'}
		<p role="status" class="px-1 py-1 text-sm text-fd-muted-foreground">Searching GitHub…</p>
	{:else if currentLookup?.status === 'error'}
		<p role="status" class="px-1 py-1 text-sm text-fd-muted-foreground">Could not search GitHub users.</p>
	{/if}
	{#if manualLogin}
		<button type="button" onclick={() => onselect(manualLogin)} onkeydown={closeOnEscape} class="{buttonStyle} mt-2 min-h-9 px-2.5 text-sm font-medium">
			Insert @{manualLogin}
		</button>
	{/if}
</div>
