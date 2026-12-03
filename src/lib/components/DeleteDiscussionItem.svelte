<script lang="ts">
	let {
		kind,
		hasReplies = false,
		onDelete
	}: { kind: 'discussion' | 'comment' | 'reply'; hasReplies?: boolean; onDelete: () => Promise<void> } = $props();

	const id = $props.id();
	const label = $derived(`Delete ${kind}`);
	const prompt = $derived(kind === 'discussion'
		? 'This permanently deletes the discussion and all of its comments and replies from GitHub.'
		: hasReplies ? 'This permanently deletes the comment text. Its replies will remain.'
		: `This permanently deletes the ${kind} from GitHub.`);
	let dialog: HTMLDialogElement;
	let busy = $state(false);
	let error = $state<string | null>(null);

	function open() {
		error = null;
		dialog.showModal();
	}

	async function confirmDelete() {
		if (busy) return;
		busy = true;
		error = null;
		try {
			await onDelete();
			dialog?.close();
		} catch (err) {
			error = err instanceof Error ? err.message : `Could not delete this ${kind}.`;
		} finally {
			busy = false;
		}
	}
</script>

<button
	type="button"
	onclick={open}
	class="rounded-md px-2 py-1 text-xs font-medium text-red-600 transition-colors hover:bg-red-500/10 dark:text-red-400"
>{label}</button>

<dialog
	bind:this={dialog}
	role="alertdialog"
	aria-labelledby={`${id}-label`}
	aria-describedby={`${id}-description`}
	oncancel={(event) => { if (busy) event.preventDefault(); }}
	class="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md rounded-2xl border border-fd-border bg-fd-card p-5 text-fd-foreground shadow-xl backdrop:bg-black/50"
>
	<h2 id={`${id}-label`} class="text-lg font-semibold">{label}?</h2>
	<p id={`${id}-description`} class="mt-2 text-sm text-fd-muted-foreground">{prompt}</p>
	{#if error}
		<p role="alert" class="mt-3 rounded-lg border border-red-500/30 p-3 text-sm text-red-600 dark:text-red-400">{error}</p>
	{/if}
	<div class="mt-5 flex flex-wrap justify-end gap-2">
		<button type="button" onclick={() => dialog.close()} disabled={busy} class="rounded-lg px-4 py-2 text-sm font-medium hover:bg-fd-accent disabled:opacity-50">Cancel</button>
		<button type="button" onclick={confirmDelete} disabled={busy} class="rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-60">
			{busy ? 'Deleting…' : label}
		</button>
	</div>
</dialog>
