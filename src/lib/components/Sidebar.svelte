<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { Category } from '$lib/github/types';

	let { categories }: { categories: Category[] } = $props();
	const current = $derived(page.params.slug);
</script>

<nav class="text-sm" aria-label="Topics">
	<p class="mb-1.5 px-2 font-semibold text-fd-muted-foreground">Topics</p>
	<div class="flex flex-wrap gap-1 lg:flex-col">
		<a
			href={resolve('/')}
			aria-current={page.route.id === '/' ? 'page' : undefined}
			class="rounded-lg px-2.5 py-2 transition-colors aria-[current=page]:bg-fd-accent aria-[current=page]:font-semibold hover:bg-fd-accent"
		>All discussions</a>
		{#each categories as category (category.id)}
			<a
				href={resolve('/t/[slug]', { slug: category.slug })}
				aria-current={current === category.slug ? 'page' : undefined}
				class="flex items-center gap-2 rounded-lg px-2.5 py-2 transition-colors aria-[current=page]:bg-fd-accent aria-[current=page]:font-semibold hover:bg-fd-accent"
			>
				<span class="w-4 shrink-0 text-center leading-none" aria-hidden="true">{@html category.emojiHTML}</span>
				{category.name}
			</a>
		{/each}
	</div>
</nav>
