<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { searchMentionUsers } from '$lib/github/api';
	import { auth } from '$lib/github/auth.svelte';
	import type { Actor } from '$lib/github/types';

	type Person = Actor & { name?: string | null };
	let {
		people,
		initialQuery = '',
		inlineQuery,
		listId,
		activeOptionId = $bindable(),
		onselect,
		onclose,
		loadingParticipants = false,
		retryParticipants
	}: {
		people: readonly Actor[];
		initialQuery?: string;
		inlineQuery?: string;
		listId?: string;
		activeOptionId?: string;
		onselect: (login: string) => void;
		onclose: () => void;
		loadingParticipants?: boolean;
		retryParticipants?: () => void;
	} = $props();

	const pickerId = $props.id();
	let input = $state<HTMLInputElement>();
	let query = $state(untrack(() => initialQuery));
	let highlighted = $state<{ term: string; login: string }>();
	let lookup = $state<{ term: string; token: string; status: 'loading' | 'ready' | 'error'; users: Person[] } | null>(null);
	const inline = $derived(inlineQuery !== undefined);
	const term = $derived((inlineQuery ?? query).trim().replace(/^@/, '').toLowerCase());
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
	const suggestions = $derived([
		...matchingParticipants.map((person) => person.login),
		...otherUsers.map((person) => person.login),
		...(manualLogin ? [manualLogin] : [])
	]);
	const activeLogin = $derived(highlighted?.term === term && suggestions.includes(highlighted.login) ? highlighted.login : undefined);
	const buttonStyle = 'rounded-md border border-fd-border bg-fd-card text-fd-foreground hover:border-fd-primary/50 hover:bg-fd-accent focus-visible:outline-2 focus-visible:outline-fd-ring';
	const optionStyle = 'flex min-h-10 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-fd-accent focus-visible:outline-2 focus-visible:outline-fd-ring';

	function optionId(login: string) {
		return `${listId ?? pickerId}-${encodeURIComponent(login.toLowerCase())}`;
	}

	$effect(() => {
		activeOptionId = inline && activeLogin ? optionId(activeLogin) : undefined;
	});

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
		input?.focus();
	}

	function closeOnEscape(event: KeyboardEvent) {
		if (event.key !== 'Escape' || event.isComposing) return false;
		event.preventDefault();
		event.stopPropagation();
		onclose();
		return true;
	}

	export function handleKeydown(event: KeyboardEvent): boolean {
		if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
		if (closeOnEscape(event)) return true;
		if (!suggestions.length) return false;
		if (event.key === 'Enter') {
			event.preventDefault();
			onselect(activeLogin ?? suggestions[0]);
			return true;
		}
		if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return false;

		event.preventDefault();
		const current = activeLogin ? suggestions.indexOf(activeLogin) : -1;
		const next = event.key === 'ArrowDown' ? (current + 1) % suggestions.length
			: current > 0 ? current - 1 : suggestions.length - 1;
		const login = suggestions[next];
		highlighted = { term, login };
		void tick().then(() => {
			if (activeLogin === login) document.getElementById(optionId(login))?.scrollIntoView({ block: 'nearest' });
		});
		return true;
	}

	function onSearchKeydown(event: KeyboardEvent) {
		if (!handleKeydown(event) && event.key === 'Enter' && !event.isComposing) event.preventDefault();
	}

	function keepEditorFocus(event: PointerEvent) {
		if (inline && event.pointerType === 'mouse') event.preventDefault();
	}
</script>

{#snippet options(users: readonly Person[], label: string)}
	<div role="group" aria-label={label} class="space-y-1 p-1.5">
		<p class="px-2 py-1 text-xs font-semibold text-fd-muted-foreground">{label}</p>
		{#each users as person (person.login.toLowerCase())}
			<button
				type="button"
				id={optionId(person.login)}
				role={inline ? 'option' : undefined}
				aria-selected={inline ? activeLogin === person.login : undefined}
				aria-label={`@${person.login}`}
				class="{optionStyle} {activeLogin === person.login ? 'bg-fd-accent' : ''}"
				onpointerdown={keepEditorFocus}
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

{#snippet closePicker()}
	<button type="button" onclick={onclose} onkeydown={closeOnEscape} class="{buttonStyle} min-h-10 shrink-0 px-2.5 text-sm font-medium">Close picker</button>
{/snippet}

<div class="border-b border-fd-border bg-fd-muted/40 p-2.5" role="group" aria-label="Mention people">
	{#if !inline}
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
			{@render closePicker()}
		</div>
	{/if}
	<div
		id={inline ? listId ?? pickerId : undefined}
		role={inline ? 'listbox' : undefined}
		aria-label={inline ? 'Mention suggestions' : undefined}
		class="{inline ? 'max-h-40' : 'max-h-60'} divide-y divide-fd-border overflow-y-auto overscroll-contain rounded-lg border border-fd-border bg-fd-card"
		class:hidden={!matchingParticipants.length && !otherUsers.length && !(inline && manualLogin)}
	>
		{#if matchingParticipants.length}{@render options(matchingParticipants, 'Discussion participants')}{/if}
		{#if otherUsers.length}{@render options(otherUsers, 'Other GitHub users')}{/if}
		{#if inline && manualLogin}
			<button
				type="button"
				role="option"
				id={optionId(manualLogin)}
				aria-selected={activeLogin === manualLogin}
				onclick={() => onselect(manualLogin)}
				onpointerdown={keepEditorFocus}
				onkeydown={closeOnEscape}
				class="{optionStyle} {activeLogin === manualLogin ? 'bg-fd-accent' : ''}"
			>Insert @{manualLogin}</button>
		{/if}
	</div>
	{#if !matchingParticipants.length && !otherUsers.length && !loadingParticipants && !retryParticipants && (!currentLookup || currentLookup.status === 'ready')}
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
	{#if inline}
		<div class="mt-2 flex justify-end">{@render closePicker()}</div>
	{:else if manualLogin}
		<button type="button" id={optionId(manualLogin)} onclick={() => onselect(manualLogin)} onkeydown={closeOnEscape} class="{buttonStyle} mt-2 min-h-9 px-2.5 text-sm font-medium {activeLogin === manualLogin ? 'bg-fd-accent' : ''}">
			Insert @{manualLogin}
		</button>
	{/if}
</div>
