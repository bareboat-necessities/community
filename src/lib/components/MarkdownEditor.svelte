<script lang="ts">
	import { forumConfig } from '$lib/config';
	import { renderMarkdown } from '$lib/github/api';
	import { basicFormats, extraFormats, formatMarkdown, type MarkdownFormat } from '$lib/markdown-editor';

	let {
		value = $bindable(''),
		placeholder = 'Write in Markdown…',
		label = 'Markdown text',
		rows = 6
	}: { value?: string; placeholder?: string; label?: string; rows?: number } = $props();

	let textarea: HTMLTextAreaElement;
	let tab = $state<'write' | 'preview'>('write');
	let moreOpen = $state(false);
	let preview = $state<{ draft: string; html: string } | null>(null);
	let previewLoading = $state(false);
	let previewError = $state(false);
	let requestNumber = 0;
	const shortcutFormats: Record<string, MarkdownFormat | undefined> = { b: 'bold', i: 'italic', k: 'link' };
	const shortcuts: Partial<Record<MarkdownFormat, string>> = {
		bold: 'Control+B Meta+B',
		italic: 'Control+I Meta+I',
		link: 'Control+K Meta+K'
	};

	function applyFormat(format: MarkdownFormat) {
		const edit = formatMarkdown(textarea.value, textarea.selectionStart, textarea.selectionEnd, format);
		textarea.focus();
		textarea.setSelectionRange(edit.replaceStart, edit.replaceEnd);
		// Use the native edit when available so toolbar actions participate in Undo.
		if (document.activeElement !== textarea || !document.execCommand?.('insertText', false, edit.replacement)) {
			textarea.setRangeText(edit.replacement, edit.replaceStart, edit.replaceEnd);
		}
		value = textarea.value;
		textarea.setSelectionRange(edit.start, edit.end);
	}

	function onEditorKeydown(event: KeyboardEvent) {
		if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.shiftKey || event.isComposing) return;
		const format = shortcutFormats[event.key.toLowerCase()];
		if (!format) return;
		event.preventDefault();
		applyFormat(format);
	}

	function showWrite() {
		requestNumber++;
		previewLoading = false;
		previewError = false;
		tab = 'write';
	}

	async function showPreview() {
		tab = 'preview';
		const draft = value;
		if (previewLoading || !draft.trim() || preview?.draft === draft) return;
		const request = ++requestNumber;
		previewLoading = true;
		previewError = false;
		try {
			const html = await renderMarkdown(draft, { publicFallback: forumConfig.archive.enabled });
			if (request === requestNumber) preview = { draft, html };
		} catch {
			if (request === requestNumber) previewError = true;
		} finally {
			if (request === requestNumber) previewLoading = false;
		}
	}
</script>

<div class="overflow-hidden rounded-xl border border-fd-border bg-fd-card">
	<div class="flex items-stretch border-b border-fd-border bg-fd-muted/50 text-sm" role="group" aria-label="Editor mode">
		<button
			type="button"
			aria-pressed={tab === 'write'}
			onclick={showWrite}
			class="px-4 py-2.5 transition-colors {tab === 'write'
				? 'border-b-2 border-fd-primary bg-fd-card font-medium'
				: 'text-fd-muted-foreground hover:text-fd-foreground'}"
		>
			Write
		</button>
		<button
			type="button"
			aria-pressed={tab === 'preview'}
			onclick={showPreview}
			class="px-4 py-2.5 transition-colors {tab === 'preview'
				? 'border-b-2 border-fd-primary bg-fd-card font-medium'
				: 'text-fd-muted-foreground hover:text-fd-foreground'}"
		>
			Preview
		</button>
		<a
			href="https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax"
			target="_blank"
			rel="noopener noreferrer"
			class="ml-auto self-center px-3 py-2 text-xs text-fd-link hover:underline"
		>Markdown guide</a>
	</div>

	<div hidden={tab !== 'write'}>
		<div class="flex flex-wrap items-center gap-x-0.5 border-b border-fd-border p-1" role="group" aria-label="Text formatting">
			{#each basicFormats as format (format.id)}
				<button
					type="button"
					aria-label={format.label}
					aria-keyshortcuts={shortcuts[format.id]}
					title={format.label}
					class="min-h-10 min-w-10 rounded-md px-1.5 font-mono text-sm font-semibold text-fd-foreground hover:bg-fd-accent focus-visible:outline-2 focus-visible:outline-fd-ring"
					class:italic={format.id === 'italic'}
					class:line-through={format.id === 'strike'}
					onpointerdown={(event) => event.preventDefault()}
					onclick={() => applyFormat(format.id)}
				>{format.symbol}</button>
			{/each}
			<button
				type="button"
				aria-expanded={moreOpen}
				class="min-h-10 rounded-md px-2 text-sm font-medium text-fd-foreground hover:bg-fd-accent focus-visible:outline-2 focus-visible:outline-fd-ring"
				onpointerdown={(event) => event.preventDefault()}
				onclick={() => (moreOpen = !moreOpen)}
			>More formatting</button>
		</div>
		{#if moreOpen}
			<div class="flex flex-wrap gap-1 border-b border-fd-border bg-fd-muted/40 p-2" role="group" aria-label="More formatting options">
				{#each extraFormats as format (format.id)}
					<button
						type="button"
						class="min-h-10 rounded-md border border-fd-border bg-fd-card px-2.5 text-sm hover:bg-fd-accent focus-visible:outline-2 focus-visible:outline-fd-ring"
						onpointerdown={(event) => event.preventDefault()}
						onclick={() => {
							moreOpen = false;
							applyFormat(format.id);
						}}
					>{format.label}</button>
				{/each}
			</div>
		{/if}
		<textarea
			bind:this={textarea}
			bind:value
			aria-label={label}
			{placeholder}
			{rows}
			onkeydown={onEditorKeydown}
			class="block w-full resize-y bg-transparent p-3 font-mono text-base outline-none placeholder:text-fd-muted-foreground focus-visible:ring-2 focus-visible:ring-fd-ring focus-visible:ring-inset sm:text-sm"
		></textarea>
	</div>
	{#if tab === 'preview'}
		<div class="markdown min-h-24 p-3" aria-busy={previewLoading}>
			{#if previewLoading}
				<p role="status" class="text-sm text-fd-muted-foreground">Rendering…</p>
			{:else if !value.trim()}
				<p class="text-sm text-fd-muted-foreground">Nothing to preview.</p>
			{:else if preview?.draft === value}
				{@html preview.html}
			{:else if previewError}
				<p role="alert" class="text-sm text-red-600 dark:text-red-400">Could not render the preview.</p>
				<button type="button" onclick={showPreview} class="text-sm font-medium text-fd-link hover:underline">Try again</button>
			{:else}
				<button type="button" onclick={showPreview} class="text-sm font-medium text-fd-link hover:underline">Refresh preview</button>
			{/if}
		</div>
	{/if}
</div>
