<script lang="ts">
	const { unread = false, large = false }: { unread?: boolean; large?: boolean } = $props();
</script>

<svg class="{large ? 'size-5' : 'size-4'} shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
	{#if unread}
		<path d="M12 5H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5M3 8l9 6 5-3.3" />
		<circle cx="19.5" cy="5.5" r="2.5" fill="currentColor" stroke="none" />
	{:else}
		<rect x="3" y="5" width="18" height="14" rx="2" />
		<path d="m3 8 9 6 9-6" />
	{/if}
</svg>
