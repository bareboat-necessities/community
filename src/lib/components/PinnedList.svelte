<script lang="ts">
	import type { DiscussionListItem } from '$lib/github/types';
	import DiscussionRow from './DiscussionRow.svelte';

	let {
		discussions,
		showCategory = true
	}: { discussions: DiscussionListItem[]; showCategory?: boolean } = $props();
	const headingId = $props.id();
</script>

{#if discussions.length > 0}
	<section aria-labelledby={headingId} class="mb-6 rounded-xl border border-fd-primary/25 border-l-3 border-l-fd-primary bg-fd-accent/60 p-3 sm:p-4">
		<h2 id={headingId} class="mb-3 flex items-center gap-1.5 text-sm font-semibold text-fd-accent-foreground">
			<svg class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<path d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1Z" />
			</svg>
			Pinned
		</h2>
		<div class="flex flex-col gap-3">
			{#each discussions as discussion (discussion.id)}
				<DiscussionRow {discussion} {showCategory} pinned />
			{/each}
		</div>
	</section>
{/if}
