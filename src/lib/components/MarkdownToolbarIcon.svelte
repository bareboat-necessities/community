<script lang="ts">
	const paths = {
		link: 'M10 13a4 4 0 0 0 6 .4l4-4a4 4 0 0 0-5.7-5.7l-2.3 2.3 M14 11a4 4 0 0 0-6-.4l-4 4a4 4 0 0 0 5.7 5.7l2.3-2.3',
		bulletList: 'M9 6h11 M9 12h11 M9 18h11 M4 6h.01 M4 12h.01 M4 18h.01',
		numberedList: 'M11 6h9 M11 12h9 M11 18h9 M3 5l2-1v6 M3 10h4 M3 15a2 2 0 1 1 3.3 1.5L3 20h4',
		taskList: 'm3 6 1.5 1.5L8 4 M11 6h9 M11 12h9 M11 18h9 M3.5 10h4v4h-4z M3.5 16h4v4h-4z',
		quote: 'M10 11H5c0-3 1.4-4.5 4-5.5 M5 11v6h5v-6 M20 11h-5c0-3 1.4-4.5 4-5.5 M15 11v6h5v-6',
		code: 'M8 6l-6 6 6 6 M16 6l6 6-6 6 M14 4l-4 16',
		codeBlock: 'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M10 9l-3 3 3 3 M14 9l3 3-3 3',
		attach: 'm21 11.5-8.6 8.6a5.2 5.2 0 0 1-7.4-7.4l9-9a3.5 3.5 0 0 1 5 5l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.4-7.4',
		emoji: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z M8 14a4.5 4.5 0 0 0 8 0 M9 9h.01 M15 9h.01',
		alert: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z M12 7.5v5 M12 16.5h.01',
		more: 'M5 12h.01 M12 12h.01 M19 12h.01'
	};
	let { name }: { name: keyof typeof paths } = $props();
</script>

<svg aria-hidden="true" focusable="false" class="size-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
	<path d={paths[name]} />
</svg>
