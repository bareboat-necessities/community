<script lang="ts">
	import { flushSync, tick } from 'svelte';
	import { appendAttachments, attachmentAccept, attachmentEndpoint, uploadAttachment, type Attachment } from '$lib/attachments';
	import { forumConfig } from '$lib/config';
	import { renderMarkdown } from '$lib/github/api';
	import { auth } from '$lib/github/auth.svelte';
	import type { Actor } from '$lib/github/types';
	import {
		activeMention,
		alertTypes,
		emojiGroups,
		extraFormatGroups,
		formatMarkdown,
		listFormats,
		mentionSelection,
		pickerFormats,
		primaryFormats,
		secondaryFormats,
		type basicFormats,
		type MarkdownFormat,
		type MarkdownFormatOptions
	} from '$lib/markdown-editor';
	import MarkdownToolbarIcon from './MarkdownToolbarIcon.svelte';
	import MentionPicker from './MentionPicker.svelte';

	let {
		value = $bindable(''),
		uploading = $bindable(false),
		uploadDisabled = false,
		placeholder = 'Write in Markdown…',
		label = 'Markdown text',
		rows = 6,
		mentionPeople,
		loadingMentionPeople,
		onMentionOpen,
		retryMentionPeople
	}: {
		value?: string;
		uploading?: boolean;
		uploadDisabled?: boolean;
		placeholder?: string;
		label?: string;
		rows?: number;
		mentionPeople?: readonly Actor[];
		loadingMentionPeople?: boolean;
		onMentionOpen?: () => void;
		retryMentionPeople?: () => void;
	} = $props();

	let textarea: HTMLTextAreaElement;
	let tab = $state<'write' | 'preview'>('write');
	type FormatMenu = 'formats' | 'mention' | (typeof pickerFormats)[number]['id'];
	let formatMenu = $state<FormatMenu | null>(null);
	let emojiQuery = $state('');
	let mentionQuery = $state('');
	let mentionButton = $state<HTMLButtonElement>();
	let mentionPicker = $state<{ focus: () => void }>();
	const editorId = $props.id();
	const inlineMentionListId = `${editorId}-mentions`;
	let inlineMention = $state<ReturnType<typeof activeMention>>(null);
	let inlineMentionPicker = $state<{ handleKeydown: (event: KeyboardEvent) => boolean }>();
	let inlineActiveOptionId = $state<string>();
	let dismissedMentionStart: number | null = null;
	let insertingFormat = false;
	let menuTrigger: HTMLButtonElement | undefined;
	let closeButton = $state<HTMLButtonElement>();
	let savedSelection: { draft: string; start: number; end: number } | undefined;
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
	const editorButton = 'rounded-md border border-fd-border bg-fd-card text-fd-foreground shadow-sm transition-colors hover:border-fd-primary/50 hover:bg-fd-accent focus-visible:outline-2 focus-visible:outline-fd-ring disabled:opacity-50';
	const toolbarButton = `${editorButton} inline-flex min-h-11 min-w-10 items-center justify-center gap-1.5 px-2 aria-expanded:border-fd-primary/60 aria-expanded:bg-fd-accent sm:min-w-11`;
	const shortcutFormats: Record<string, MarkdownFormat | undefined> = { b: 'bold', i: 'italic', k: 'link' };
	const shortcuts: Partial<Record<MarkdownFormat, string>> = {
		bold: 'Control+B Meta+B',
		italic: 'Control+I Meta+I',
		link: 'Control+K Meta+K'
	};
	const visibleEmoji = $derived.by(() => {
		const query = emojiQuery.trim().toLowerCase().replace(/^:|:$/g, '');
		if (!query) return emojiGroups;
		return emojiGroups.map((group) => ({
			...group,
			emoji: group.emoji.filter(({ glyph, name, shortcode }) =>
				name.toLowerCase().includes(query) || shortcode.includes(query) || glyph === query
			)
		})).filter((group) => group.emoji.length);
	});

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

	function editorSelection() {
		const draft = textarea.value;
		if (savedSelection?.draft === draft) return savedSelection;
		return { draft, start: textarea.selectionStart, end: textarea.selectionEnd };
	}

	function clearSavedSelection() {
		savedSelection = undefined;
	}

	function clearInlineMention() {
		inlineMention = null;
		inlineActiveOptionId = undefined;
	}

	function mentionAtCaret() {
		const { value, selectionStart, selectionEnd } = textarea;
		return selectionStart === selectionEnd ? activeMention(value, selectionStart) : null;
	}

	function refreshInlineMention() {
		if (!mentionPeople || insertingFormat) return;
		const next = mentionAtCaret();
		if (!next) dismissedMentionStart = null;
		if (!next || next.start === dismissedMentionStart) {
			clearInlineMention();
			return;
		}
		if (!inlineMention) {
			formatMenu = null;
			onMentionOpen?.();
		}
		inlineMention = next;
	}

	function onEditorInput(event: Event) {
		clearSavedSelection();
		const input = event as InputEvent;
		if (input.isComposing) return;
		if (input.data === '@') dismissedMentionStart = null;
		refreshInlineMention();
	}

	function dismissInlineMention() {
		dismissedMentionStart = inlineMention?.start ?? null;
		clearInlineMention();
		textarea.focus();
	}

	function applyInlineMention(login: string) {
		const current = mentionAtCaret();
		if (!current || current.start !== inlineMention?.start) {
			clearInlineMention();
			return;
		}
		savedSelection = { draft: textarea.value, start: current.start, end: current.end };
		applyFormat('mention', { mention: login });
	}

	function applyFormat(format: MarkdownFormat, options?: MarkdownFormatOptions) {
		const { draft, start, end } = editorSelection();
		const edit = formatMarkdown(draft, start, end, format, options);
		clearSavedSelection();
		clearInlineMention();
		formatMenu = null;
		insertingFormat = true;
		try {
			textarea.focus();
			textarea.setSelectionRange(edit.replaceStart, edit.replaceEnd);
			// Use the native edit when available so selections participate in Undo.
			if (document.activeElement !== textarea || !document.execCommand?.('insertText', false, edit.replacement)) {
				textarea.setRangeText(edit.replacement, edit.replaceStart, edit.replaceEnd);
			}
			value = textarea.value;
			textarea.setSelectionRange(edit.start, edit.end);
		} finally {
			insertingFormat = false;
		}
	}

	async function toggleFormatMenu(next: FormatMenu, trigger: HTMLButtonElement) {
		clearInlineMention();
		if (formatMenu === next) {
			closeFormatMenu();
			return;
		}
		// Keep the editing range while the picker temporarily owns keyboard focus.
		savedSelection = editorSelection();
		menuTrigger = next === 'mention' ? mentionButton : trigger;
		emojiQuery = '';
		if (next === 'mention') {
			const { draft, start, end } = savedSelection;
			const selection = mentionSelection(draft, start, end);
			savedSelection = { draft, start: selection.start, end: selection.end };
			mentionQuery = selection.query;
			onMentionOpen?.();
		}
		formatMenu = next;
		if (next !== 'formats') {
			await tick();
			if (next === 'mention') mentionPicker?.focus();
			else closeButton?.focus();
		}
	}

	function closeFormatMenu() {
		formatMenu = null;
		menuTrigger?.focus();
	}

	function closeMenuOnEscape(event: KeyboardEvent) {
		if (event.key !== 'Escape' || !formatMenu) return;
		event.preventDefault();
		event.stopPropagation();
		closeFormatMenu();
	}

	function onEditorKeydown(event: KeyboardEvent) {
		if (inlineMention && inlineMentionPicker?.handleKeydown(event)) return;
		if (event.key === 'Escape' && formatMenu) {
			closeMenuOnEscape(event);
			return;
		}
		clearSavedSelection();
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

	export function focus() {
		if (tab === 'preview') flushSync(showWrite);
		textarea.focus();
	}

	async function showPreview() {
		clearInlineMention();
		formatMenu = null;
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

{#snippet formatButton(format: (typeof basicFormats)[number])}
	<button
		type="button"
		aria-label={format.label}
		aria-keyshortcuts={shortcuts[format.id]}
		title={format.label}
		class={toolbarButton}
		onpointerdown={(event) => event.preventDefault()}
		onclick={() => applyFormat(format.id)}
		onkeydown={closeMenuOnEscape}
	>
		{#if 'symbol' in format}
			<span aria-hidden="true" class="font-sans text-lg {format.id === 'heading' || format.id === 'bold' ? 'font-black' : 'font-semibold'}" class:italic={format.id === 'italic'} class:line-through={format.id === 'strike'}>{format.symbol}</span>
		{:else}
			<MarkdownToolbarIcon name={format.id} />
		{/if}
	</button>
{/snippet}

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

	<div
		hidden={tab !== 'write'}
		onfocusout={(event) => {
			if (inlineMention && event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) {
				clearInlineMention();
			}
		}}
	>
		<div class="border-b border-fd-border bg-fd-muted/40 p-2">
			<div class="flex flex-wrap items-start gap-x-2.5 gap-y-1.5" role="group" aria-label="Text formatting">
				<div class="flex flex-wrap gap-1" role="group" aria-label="Text styles">
					{#each primaryFormats as format (format.id)}
						{@render formatButton(format)}
					{/each}
				</div>
				<div class="flex flex-wrap gap-1" role="group" aria-label="Lists">
					{#each listFormats as format (format.id)}
						{@render formatButton(format)}
					{/each}
				</div>
				<div class="flex flex-wrap gap-1" role="group" aria-label="Insert into discussion">
					{#if canAttach}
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
							aria-label="Attach files"
							title="Attach files"
							disabled={uploading || uploadDisabled}
							onclick={() => filePicker?.click()}
							onkeydown={closeMenuOnEscape}
							class="{toolbarButton} text-sm font-semibold"
						>
							<MarkdownToolbarIcon name="attach" />
							<span aria-hidden="true" class="hidden sm:inline">Attach</span>
						</button>
					{/if}
					{#each pickerFormats as format (format.id)}
						<button
							type="button"
							aria-label={format.label}
							title={format.label}
							aria-expanded={formatMenu === format.id}
							class="{toolbarButton} text-sm font-semibold"
							onpointerdown={(event) => event.preventDefault()}
							onclick={(event) => toggleFormatMenu(format.id, event.currentTarget)}
							onkeydown={closeMenuOnEscape}
						>
							<MarkdownToolbarIcon name={format.id} />
							{#if format.id === 'emoji'}<span aria-hidden="true" class="hidden sm:inline">{format.label}</span>{/if}
						</button>
					{/each}
					{#if mentionPeople}
						<button
							bind:this={mentionButton}
							type="button"
							aria-label="Mention people"
							title="Mention people"
							aria-expanded={formatMenu === 'mention'}
							class={toolbarButton}
							onpointerdown={(event) => event.preventDefault()}
							onclick={(event) => toggleFormatMenu('mention', event.currentTarget)}
							onkeydown={closeMenuOnEscape}
						><span aria-hidden="true" class="text-lg font-semibold">@</span></button>
					{/if}
				</div>
				<div class="flex flex-wrap gap-1" role="group" aria-label="Additional formatting">
					{#each secondaryFormats as format (format.id)}
						{@render formatButton(format)}
					{/each}
					<button
						type="button"
						aria-label="More formatting"
						title="More formatting"
						aria-expanded={formatMenu === 'formats'}
						class={toolbarButton}
						onpointerdown={(event) => event.preventDefault()}
						onclick={(event) => toggleFormatMenu('formats', event.currentTarget)}
						onkeydown={closeMenuOnEscape}
					><MarkdownToolbarIcon name="more" /></button>
				</div>
			</div>
			{#if canAttach}
				<p class="mt-1.5 text-xs text-fd-muted-foreground">Files are public on upload. Up to 10 MiB each.</p>
			{/if}
		</div>
		{#if formatMenu === 'mention' && mentionPeople}
			<MentionPicker
				bind:this={mentionPicker}
				people={mentionPeople}
				initialQuery={mentionQuery}
				loadingParticipants={loadingMentionPeople}
				retryParticipants={retryMentionPeople}
				onselect={(login) => applyFormat('mention', { mention: login })}
				onclose={closeFormatMenu}
			/>
		{:else if formatMenu}
			<div class="border-b border-fd-border bg-fd-muted/40 p-2.5" role="group" aria-label={formatMenu === 'formats' ? 'More formatting options' : formatMenu === 'emoji' ? 'Choose emoji' : 'Choose alert'}>
				{#if formatMenu === 'formats'}
					<div class="grid items-start gap-2 sm:grid-cols-3">
						{#each extraFormatGroups as group (group.title)}
							<div class="min-w-0 rounded-lg border border-fd-border bg-fd-card p-1" role="group" aria-label={group.title}>
								<p class="px-2 pt-1.5 pb-1 text-xs font-semibold text-fd-muted-foreground">{group.title}</p>
								<div class="grid grid-cols-2 gap-1 sm:grid-cols-1">
									{#each group.formats as format (format.id)}
										<button
											type="button"
											class="{editorButton} min-h-10 px-2 py-1.5 text-left text-sm leading-snug"
											onpointerdown={(event) => event.preventDefault()}
											onclick={(event) => format.id === 'mention' && mentionPeople
												? toggleFormatMenu('mention', event.currentTarget)
												: applyFormat(format.id)}
											onkeydown={closeMenuOnEscape}
										>{format.label}</button>
									{/each}
								</div>
							</div>
						{/each}
					</div>
				{:else}
					<div class="mb-2 flex flex-wrap items-center justify-between gap-2">
						<p class="text-sm font-semibold">{formatMenu === 'emoji' ? 'Emoji' : 'Alert type'}</p>
						<button
							bind:this={closeButton}
							type="button"
							onclick={closeFormatMenu}
							onkeydown={closeMenuOnEscape}
							class="{editorButton} min-h-9 px-2.5 text-sm font-medium"
						>Close picker</button>
					</div>
					{#if formatMenu === 'emoji'}
						<input
							type="search"
							bind:value={emojiQuery}
							aria-label="Search emoji"
							placeholder="Search emoji"
							onkeydown={(event) => {
								closeMenuOnEscape(event);
								if (event.key === 'Enter') event.preventDefault();
							}}
							class="mb-2 min-h-10 w-full rounded-lg border border-fd-border bg-fd-card px-3 text-base sm:text-sm"
						/>
						<div class="max-h-64 overflow-y-auto rounded-lg bg-fd-card px-2 py-1" role="group" aria-label="Emoji picker">
							{#each visibleEmoji as group (group.title)}
								<p class="px-1 pt-2 pb-1 text-xs font-semibold text-fd-muted-foreground">{group.title}</p>
								<div class="flex flex-wrap gap-1" role="group" aria-label={group.title}>
									{#each group.emoji as emoji (emoji.shortcode)}
										<button
											type="button"
											aria-label={emoji.name}
											title={emoji.name}
											class="{editorButton} size-10 text-xl"
											onpointerdown={(event) => event.preventDefault()}
											onclick={() => applyFormat('emoji', { emoji: emoji.shortcode })}
											onkeydown={closeMenuOnEscape}
										>{emoji.glyph}</button>
									{/each}
								</div>
							{:else}
								<p role="status" class="px-1 py-2 text-sm text-fd-muted-foreground">No emoji found.</p>
							{/each}
						</div>
					{:else}
						<div class="grid gap-1.5 sm:grid-cols-2" role="group" aria-label="Alert types">
							{#each alertTypes as alert (alert.id)}
								<button
									type="button"
									aria-label={alert.label}
									class="{editorButton} px-3 py-2 text-left"
									onpointerdown={(event) => event.preventDefault()}
									onclick={() => applyFormat('alert', { alertType: alert.id })}
									onkeydown={closeMenuOnEscape}
								>
									<span class="block text-sm font-semibold">{alert.label}</span>
									<span class="block text-xs text-fd-muted-foreground">{alert.description}</span>
								</button>
							{/each}
						</div>
					{/if}
				{/if}
			</div>
		{/if}
		<textarea
			bind:this={textarea}
			bind:value
			aria-label={label}
			aria-autocomplete={mentionPeople ? 'list' : undefined}
			aria-controls={inlineMention ? inlineMentionListId : undefined}
			aria-activedescendant={inlineActiveOptionId}
			{placeholder}
			{rows}
			onkeydown={onEditorKeydown}
			onpointerdown={clearSavedSelection}
			oninput={onEditorInput}
			oncompositionend={refreshInlineMention}
			onselectionchange={() => {
				if (inlineMention && document.activeElement === textarea) refreshInlineMention();
			}}
			onpaste={(event) => attachDroppedOrPasted(event, event.clipboardData)}
			ondragover={(event) => {
				if (canAttach && event.dataTransfer?.types.includes('Files')) event.preventDefault();
			}}
			ondrop={(event) => attachDroppedOrPasted(event, event.dataTransfer)}
			class="block w-full resize-y bg-transparent p-3 font-mono text-base outline-none placeholder:text-fd-muted-foreground focus-visible:ring-2 focus-visible:ring-fd-ring focus-visible:ring-inset sm:text-sm"
		></textarea>
		{#if inlineMention && mentionPeople}
			<MentionPicker
				bind:this={inlineMentionPicker}
				bind:activeOptionId={inlineActiveOptionId}
				people={mentionPeople}
				inlineQuery={inlineMention.query}
				listId={inlineMentionListId}
				loadingParticipants={loadingMentionPeople}
				retryParticipants={retryMentionPeople}
				onselect={applyInlineMention}
				onclose={dismissInlineMention}
			/>
		{/if}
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
	{#if canAttach && (uploadStatus || uploadErrors.length)}
		<div class="border-t border-fd-border px-3 py-2 text-sm">
			{#if uploadStatus}<p role="status" class="mt-1 text-xs text-fd-muted-foreground">{uploadStatus}</p>{/if}
			{#if uploadErrors.length}
				<ul role="alert" class="mt-1 space-y-1 break-words text-xs text-red-600 dark:text-red-400">
					{#each uploadErrors as error}<li>{error}</li>{/each}
				</ul>
			{/if}
		</div>
	{/if}
</div>
