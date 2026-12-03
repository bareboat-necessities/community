<script lang="ts">
	type DiscussionTarget = { number: number; title: string };
	let {
		kind,
		targetId,
		discussion,
		hasReplies = false,
		onDelete
	}: {
		kind: 'discussion' | 'comment' | 'reply';
		targetId: string;
		discussion?: DiscussionTarget;
		hasReplies?: boolean;
		onDelete: (id: string) => Promise<void>;
	} = $props();

	const id = $props.id();
	const label = $derived(`Delete ${kind}`);
	const prompt = $derived(kind === 'discussion'
		? 'This permanently deletes the discussion and all of its comments and replies from GitHub.'
		: hasReplies ? 'This permanently deletes the comment text. Its replies will remain.'
		: `This permanently deletes the ${kind} from GitHub.`);
	let dialog: HTMLDialogElement;
	let busy = $state(false);
	let error = $state<string | null>(null);
	let selected = $state<{ id: string; discussion?: DiscussionTarget } | null>(null);
	let confirmation = $state('');
	const canOpen = $derived.by(() => {
		if (!targetId) return false;
		if (kind !== 'discussion') return true;
		return !!discussion && discussion.number > 0 && Number.isSafeInteger(discussion.number) && !!discussion.title.trim();
	});
	const canConfirm = $derived.by(() => {
		if (!canOpen || selected?.id !== targetId) return false;
		if (kind !== 'discussion') return true;
		const chosen = selected.discussion;
		return !!chosen && chosen.number === discussion?.number && chosen.title === discussion.title &&
			confirmation.trim() === String(chosen.number);
	});

	function open() {
		if (!canOpen || dialog.open) return;
		selected = { id: targetId, discussion: discussion && { ...discussion } };
		confirmation = '';
		error = null;
		dialog.showModal();
	}

	async function confirmDelete() {
		const target = selected;
		if (busy || !dialog.open || !canConfirm || !target) return;
		busy = true;
		error = null;
		try {
			await onDelete(target.id);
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
	disabled={!canOpen}
	class="rounded-md px-2 py-1 text-xs font-medium text-red-600 transition-colors hover:bg-red-500/10 dark:text-red-400"
>{label}</button>

<dialog
	bind:this={dialog}
	role="alertdialog"
	aria-labelledby={`${id}-label`}
	aria-describedby={selected?.discussion ? `${id}-target ${id}-description` : `${id}-description`}
	oncancel={(event) => { if (busy) event.preventDefault(); }}
	onclose={() => { selected = null; confirmation = ''; }}
	class="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md rounded-2xl border border-fd-border bg-fd-card p-5 text-fd-foreground shadow-xl backdrop:bg-black/50"
>
	<h2 id={`${id}-label`} class="text-lg font-semibold">{label}?</h2>
	{#if selected?.discussion}
		<p id={`${id}-target`} class="mt-2 font-semibold wrap-anywhere">#{selected.discussion.number} · {selected.discussion.title}</p>
	{/if}
	<p id={`${id}-description`} class="mt-2 text-sm text-fd-muted-foreground">{prompt}</p>
	{#if selected?.discussion}
		<label for={`${id}-number`} class="mt-4 block text-sm font-medium">Type {selected.discussion.number} to confirm</label>
		<input
			id={`${id}-number`}
			type="text"
			inputmode="numeric"
			autocomplete="off"
			bind:value={confirmation}
			disabled={busy}
			class="mt-1 w-full rounded-lg border border-fd-border bg-fd-background px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-fd-ring"
		/>
	{/if}
	{#if error}
		<p role="alert" class="mt-3 rounded-lg border border-red-500/30 p-3 text-sm text-red-600 dark:text-red-400">{error}</p>
	{/if}
	<div class="mt-5 flex flex-wrap justify-end gap-2">
		<button type="button" onclick={() => dialog.close()} disabled={busy} class="rounded-lg px-4 py-2 text-sm font-medium hover:bg-fd-accent disabled:opacity-50">Cancel</button>
		<button type="button" onclick={confirmDelete} disabled={busy || !canConfirm} class="rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-60">
			{busy ? 'Deleting…' : selected?.discussion ? `Delete #${selected.discussion.number}` : label}
		</button>
	</div>
</dialog>
