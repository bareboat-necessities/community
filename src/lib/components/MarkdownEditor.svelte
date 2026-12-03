<script lang="ts">
	import { appendAttachments, attachmentAccept, attachmentEndpoint, uploadAttachment, type Attachment } from '$lib/attachments';
	import { forumConfig } from '$lib/config';
	import { renderMarkdown } from '$lib/github/api';
	import { auth } from '$lib/github/auth.svelte';
	import { basicFormats, extraFormats, formatMarkdown, type MarkdownFormat } from '$lib/markdown-editor';

	let {
		value = $bindable(''),
		uploading = $bindable(false),
		uploadDisabled = false,
		placeholder = 'Write in Markdown…',
		label = 'Markdown text',
		rows = 6
	}: { value?: string; uploading?: boolean; uploadDisabled?: boolean; placeholder?: string; label?: string; rows?: number } = $props();

	let textarea: HTMLTextAreaElement;
	let tab = $state<'write' | 'preview'>('write');
	let moreOpen = $state(false);
	let preview = $state<{ draft: string; html: string } | null>(null);
	let previewLoading = $state(false);
	let previewError = $state(false);
	let requestNumber = 0;
	let filePicker = $state<HTMLInputElement>();
	let uploadStatus = $state('');
	let uploadErrors = $state<string[]>([]);
	let activeUpload: { token: string; controller: AbortController } | null = null;
	const endpoint = attachmentEndpoint(forumConfig.auth.oauth.attachmentUrl);
	const canAttach = $derived(Boolean(endpoint && auth.signedIn && auth.token));
	const shortcutFormats: Record<string, MarkdownFormat | undefined> = { b: 'bold', i: 'italic', k: 'link' };
	const shortcuts: Partial<Record<MarkdownFormat, string>> = {
		bold: 'Control+B Meta+B',
		italic: 'Control+I Meta+I',
		link: 'Control+K Meta+K'
	};

	$effect(() => {
		const token = auth.token;
		return () => {
			if (activeUpload && activeUpload.token === token) {
				activeUpload.controller.abort();
				activeUpload = null;
				uploading = false;
				uploadStatus = '';
				uploadErrors = [];
			}
		};
	});

	async function attach(files: File[]) {
		const token = auth.token;
		if (!endpoint || !token || !canAttach || !files.length || activeUpload || uploadDisabled) return;
		const upload = { token, controller: new AbortController() };
		const isCurrent = () => activeUpload === upload && auth.token === token;
		activeUpload = upload;
		uploading = true;
		uploadStatus = 'Uploading…';
		uploadErrors = [];
		const attachments: Attachment[] = [];
		try {
			for (const file of files) {
				if (!isCurrent()) return;
				try {
					attachments.push(await uploadAttachment(endpoint, token, file, upload.controller.signal));
				} catch (error) {
					if (!isCurrent()) return;
					const message = error instanceof Error ? error.message : 'Could not upload the file. Try again.';
					uploadErrors.push(`${file.name}: ${message}`);
				}
			}
			if (!isCurrent()) return;
			const draft = value;
			if (attachments.length) {
				const next = appendAttachments(draft, attachments);
				if (textarea.value === draft) {
					textarea.setRangeText(next.slice(draft.length), draft.length, draft.length, 'preserve');
				}
				value = next;
			}
			uploadStatus = attachments.length === 1 ? 'Attached 1 file.' :
				attachments.length ? `Attached ${attachments.length} files.` : '';
		} finally {
			if (activeUpload === upload) {
				activeUpload = null;
				uploading = false;
			}
		}
	}

	function attachDroppedOrPasted(event: DragEvent | ClipboardEvent, transfer: DataTransfer | null) {
		if (!canAttach || !transfer?.files.length) return;
		event.preventDefault();
		void attach([...transfer.files]);
	}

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
			onpaste={(event) => attachDroppedOrPasted(event, event.clipboardData)}
			ondragover={(event) => {
				if (canAttach && event.dataTransfer?.types.includes('Files')) event.preventDefault();
			}}
			ondrop={(event) => attachDroppedOrPasted(event, event.dataTransfer)}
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
	{#if canAttach && (tab === 'write' || uploadStatus || uploadErrors.length)}
		<div class="border-t border-fd-border px-3 py-2 text-sm">
			{#if tab === 'write'}
				<div class="flex flex-wrap items-center gap-x-3 gap-y-1">
					<input
						bind:this={filePicker}
						type="file"
						aria-label="Files to attach"
						hidden
						multiple
						accept={attachmentAccept}
						onchange={(event) => {
							const files = [...(event.currentTarget.files ?? [])];
							event.currentTarget.value = '';
							void attach(files);
						}}
					/>
					<button
						type="button"
						disabled={uploading || uploadDisabled}
						onclick={() => filePicker?.click()}
						class="min-h-10 rounded-md border border-fd-border px-2.5 font-medium hover:bg-fd-accent focus-visible:outline-2 focus-visible:outline-fd-ring disabled:opacity-50"
					>Attach files</button>
					<p class="text-xs text-fd-muted-foreground">Files are public on upload. Up to 10 MiB each.</p>
				</div>
			{/if}
			{#if uploadStatus}<p role="status" class="mt-1 text-xs text-fd-muted-foreground">{uploadStatus}</p>{/if}
			{#if uploadErrors.length}
				<ul role="alert" class="mt-1 space-y-1 break-words text-xs text-red-600 dark:text-red-400">
					{#each uploadErrors as error}<li>{error}</li>{/each}
				</ul>
			{/if}
		</div>
	{/if}
</div>
