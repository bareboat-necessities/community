<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { DiscussionSection } from '$lib/config/schema';
	import type { Category } from '$lib/github/types';

	let {
		categories,
		sections,
		showHome = true
	}: {
		categories: Category[];
		sections: DiscussionSection[];
		showHome?: boolean;
	} = $props();
	const current = $derived(page.params.slug);
	const navigation = $derived.by(() => {
		const remaining = new Map(categories.map((category) => [category.slug, category]));
		const groups: { name: string; categories: Category[] }[] = [];
		for (const section of sections) {
			const members: Category[] = [];
			for (const slug of section.categorySlugs) {
				const category = remaining.get(slug);
				if (!category) continue;
				members.push(category);
				remaining.delete(slug);
			}
			if (members.length) groups.push({ name: section.name, categories: members });
		}
		return { groups, ungrouped: [...remaining.values()] };
	});
</script>

{#snippet categoryLinks(items: Category[])}
	<div class="flex flex-wrap gap-1 px-1 lg:flex-col">
		{#each items as category (category.id)}
			<a
				href={resolve('/t/[slug]', { slug: category.slug })}
				aria-current={current === category.slug ? 'page' : undefined}
				class="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 transition-colors aria-[current=page]:bg-fd-accent aria-[current=page]:font-semibold hover:bg-fd-accent"
			>
				<span class="w-4 shrink-0 text-center leading-none" aria-hidden="true">{@html category.emojiHTML}</span>
				{category.name}
			</a>
		{/each}
	</div>
{/snippet}

<nav class="space-y-1 text-sm" aria-label="Topics">
	{#if showHome}
		<a
			href={resolve('/')}
			aria-current={page.route.id === '/' ? 'page' : undefined}
			class="block rounded-lg px-2.5 py-2 transition-colors aria-[current=page]:bg-fd-accent aria-[current=page]:font-semibold hover:bg-fd-accent"
		>All discussions</a>
	{/if}
	{#each navigation.groups as group}
		<details open class="border-t border-fd-border py-1">
			<summary class="cursor-pointer rounded-lg px-2.5 py-1.5 font-semibold hover:bg-fd-accent">
				{group.name}
			</summary>
			{@render categoryLinks(group.categories)}
		</details>
	{/each}
	{#if navigation.ungrouped.length}
		{#if navigation.groups.length}
			<p class="border-t border-fd-border px-2.5 pt-2 font-semibold">Other topics</p>
		{/if}
		{@render categoryLinks(navigation.ungrouped)}
	{/if}
</nav>
