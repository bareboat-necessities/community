<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { DiscussionSection } from '$lib/config/schema';
	import type { Category } from '$lib/github/types';
	import { groupCategories } from '$lib/sections';
	import { SvelteSet } from 'svelte/reactivity';

	let {
		categories,
		sections,
		showHome = true
	}: {
		categories: Category[];
		sections: DiscussionSection[];
		showHome?: boolean;
	} = $props();
	const navId = $props.id();
	const collapsed = new SvelteSet<string>();
	const currentTopic = $derived(page.route.id === '/t/[slug]' ? page.params.slug : undefined);
	const currentSection = $derived(page.route.id === '/s/[slug]' ? page.params.slug : undefined);
	const navigation = $derived(groupCategories(categories, sections));
</script>

{#snippet categoryLinks(items: Category[])}
	<div class="flex flex-wrap gap-1 px-1 lg:flex-col">
		{#each items as category (category.id)}
			<a
				href={resolve('/t/[slug]', { slug: category.slug })}
				aria-current={currentTopic === category.slug ? 'page' : undefined}
				class="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 transition-colors aria-[current=page]:bg-fd-accent aria-[current=page]:font-semibold hover:bg-fd-accent"
			>
				<span class="w-4 shrink-0 text-center leading-none" aria-hidden="true">{@html category.emojiHTML}</span>
				{category.name}
			</a>
		{/each}
	</div>
{/snippet}

<nav class="space-y-1 text-sm" aria-label="Discussion sections and topics">
	{#if showHome}
		<a
			href={resolve('/')}
			aria-current={page.route.id === '/' ? 'page' : undefined}
			class="block rounded-lg px-2.5 py-2 transition-colors aria-[current=page]:bg-fd-accent aria-[current=page]:font-semibold hover:bg-fd-accent"
		>All discussions</a>
	{/if}
	{#each navigation.groups as group (group.slug)}
		{@const expanded = !collapsed.has(group.slug)}
		{@const topicsId = `${navId}-${group.id}`}
		<div class="border-t border-fd-border py-1">
			<div class="flex items-center gap-1">
				<a
					href={resolve('/s/[slug]', { slug: group.slug })}
					aria-current={currentSection === group.slug ? 'page' : undefined}
					class="flex-1 rounded-lg px-2.5 py-2 font-semibold break-words min-w-0 transition-colors aria-[current=page]:bg-fd-accent aria-[current=page]:text-fd-accent-foreground hover:bg-fd-accent"
				>{group.name}</a>
				<button
					type="button"
					aria-label={`${expanded ? 'Collapse' : 'Expand'} ${group.name} topics`}
					aria-controls={topicsId}
					aria-expanded={expanded}
					class="size-9 shrink-0 rounded-lg text-lg leading-none text-fd-muted-foreground hover:bg-fd-accent hover:text-fd-accent-foreground"
					onclick={() => expanded ? collapsed.add(group.slug) : collapsed.delete(group.slug)}
				><span aria-hidden="true">{expanded ? '−' : '+'}</span></button>
			</div>
			<div id={topicsId} hidden={!expanded}>
				{@render categoryLinks(group.categories)}
			</div>
		</div>
	{/each}
	{#if navigation.ungrouped.length}
		{#if navigation.groups.length}
			<p class="border-t border-fd-border px-2.5 pt-2 font-semibold">Other topics</p>
		{/if}
		{@render categoryLinks(navigation.ungrouped)}
	{/if}
</nav>
