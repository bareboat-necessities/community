<script lang="ts">
	import { githubDiscussionUrl } from '$lib/config';
	import type { DiscussionListItem } from '$lib/github/types';
	import { canManageDiscussionPins, rememberPinManagementVisit } from '$lib/ui.svelte';

	let {
		discussion,
		pinned,
		showStatus = false
	}: {
		discussion: Pick<DiscussionListItem, 'number' | 'title'>;
		pinned: boolean;
		showStatus?: boolean;
	} = $props();

	const label = $derived(pinned ? 'Unpin on GitHub' : 'Manage pin on GitHub');
</script>

{#snippet pinIcon()}
	<svg class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		<path d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1Z" />
	</svg>
{/snippet}

{#if canManageDiscussionPins()}
	<a
		href={githubDiscussionUrl(discussion.number)}
		target="_blank"
		rel="noopener noreferrer"
		aria-label={`${label} for ${discussion.title} (opens in a new tab)`}
		title="Use the pin controls in the discussion’s GitHub sidebar"
		onclick={rememberPinManagementVisit}
		onauxclick={(event) => { if (event.button === 1) rememberPinManagementVisit(); }}
		class="relative z-10 inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-full border border-fd-border px-2.5 text-xs font-medium text-fd-link hover:bg-fd-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
	>
		{@render pinIcon()}
		{label}
	</a>
{:else if pinned && showStatus}
	<span class="inline-flex items-center gap-1 rounded-full border border-fd-border px-2 py-0.5 text-xs">
		{@render pinIcon()}
		Pinned
	</span>
{/if}
