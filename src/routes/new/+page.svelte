<script lang="ts">
	import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onDestroy, untrack } from 'svelte';
	import Loading from '$lib/components/Loading.svelte';
	import MarkdownEditor from '$lib/components/MarkdownEditor.svelte';
	import SignInPrompt from '$lib/components/SignInPrompt.svelte';
	import { forumConfig, githubNewDiscussionUrl } from '$lib/config';
	import { clearDiscussionDraft, readDiscussionDraft, saveDiscussionDraft, type DiscussionDraft } from '$lib/discussion-draft';
	import { createDiscussion } from '$lib/github/api';
	import { auth } from '$lib/github/auth.svelte';
	import { groupCategories } from '$lib/sections';
	import { loadOverview, postableCategories, ui } from '$lib/ui.svelte';

	let title = $state('');
	let body = $state('');
	let sectionChoice = $state('');
	let topicChoice = $state<string | null>(null);
	let posting = $state(false);
	let uploading = $state(false);
	let published = $state<number | null>(null);
	let error = $state<string | null>(null);
	let validationAttempted = $state(false);
	let editor = $state<{ focus: () => void }>();
	let draftLogin = $state<string | null>(null);
	let lastSavedDraft: DiscussionDraft | null = null;
	let active = true;

	const login = $derived(auth.viewer?.login.toLowerCase() ?? null);
	const topic = $derived(page.url.searchParams.get('topic'));
	const githubOnly = $derived(topic !== null && forumConfig.content.topics.githubOnly.includes(topic));
	const categories = $derived(postableCategories().filter((category) => !forumConfig.content.topics.githubOnly.includes(category.slug)));
	const { groups, ungrouped } = $derived(groupCategories(categories, ui.sections));
	const initialCategory = $derived(categories.find((category) => category.slug === topic));
	const sectionId = $derived.by(() => {
		if (!groups.length) return '';
		const chosenTopic = categories.find((category) => category.id === topicChoice);
		if (chosenTopic) return groups.find((group) => group.categories.includes(chosenTopic))?.id ?? 'other';
		if (groups.some((group) => group.id === sectionChoice) || (sectionChoice === 'other' && ungrouped.length)) {
			return sectionChoice;
		}
		if (!initialCategory) return '';
		return groups.find((group) => group.categories.includes(initialCategory))?.id ?? 'other';
	});
	const sectionCategories = $derived.by(() => {
		if (!groups.length) return categories;
		if (sectionId === 'other') return ungrouped;
		return groups.find((group) => group.id === sectionId)?.categories ?? [];
	});
	const categoryId = $derived.by(() => {
		const preferredTopic = sectionCategories.find((category) => category.id === (topicChoice ?? initialCategory?.id));
		if (preferredTopic) return preferredTopic.id;
		if (groups.length && topicChoice !== null) return '';
		return !groups.length || sectionCategories.length === 1 ? sectionCategories[0]?.id ?? '' : '';
	});
	const selectedCategory = $derived(sectionCategories.find((category) => category.id === categoryId));
	const hasDraft = $derived(Boolean(title.trim() || body.trim() || sectionChoice || topicChoice !== null));
	const missing = $derived.by(() => {
		if (groups.length && !sectionId) return { field: 'section', message: 'Choose a section before publishing.' };
		if (!sectionCategories.some((category) => category.id === categoryId)) {
			return { field: 'topic', message: 'Choose a topic before publishing.' };
		}
		if (!title.trim()) return { field: 'title', message: 'Enter a title before publishing.' };
		if (!body.trim()) return { field: 'body', message: 'Write a discussion body before publishing.' };
		return null;
	});

	$effect(() => {
		const account = login;
		if (account === draftLogin) return;
		untrack(() => {
			const saved = account ? readDiscussionDraft(account) : null;
			const restoreDestination = saved && (!topic || saved.entryTopic === topic);
			title = saved?.title ?? '';
			body = saved?.body ?? '';
			sectionChoice = restoreDestination ? saved.sectionChoice : '';
			topicChoice = restoreDestination ? saved.topicChoice : null;
			lastSavedDraft = saved;
			error = null;
			validationAttempted = false;
			published = null;
			draftLogin = account;
		});
	});

	function draftSnapshot(): DiscussionDraft {
		return {
			title,
			body,
			sectionChoice: hasDraft ? sectionId : '',
			topicChoice: hasDraft ? (categoryId || topicChoice) : null,
			entryTopic: topic
		};
	}

	function sameDraft(left: DiscussionDraft | null, right: DiscussionDraft) {
		return left?.title === right.title && left.body === right.body &&
			left.sectionChoice === right.sectionChoice && left.topicChoice === right.topicChoice &&
			left.entryTopic === right.entryTopic;
	}

	function saveCurrentDraft() {
		if (!login || draftLogin !== login || published !== null || githubOnly || !ui.categoriesLoaded || ui.bootedFromArchive) return;
		if (!hasDraft && !lastSavedDraft) return;
		const draft = draftSnapshot();
		if (sameDraft(lastSavedDraft, draft)) return;
		saveDiscussionDraft(login, draft);
		lastSavedDraft = draft;
	}

	$effect(saveCurrentDraft);
	beforeNavigate(saveCurrentDraft);
	onDestroy(() => { active = false; });

	afterNavigate(({ from, to }) => {
		if (from?.route.id !== '/new') return;
		if (from?.url?.searchParams.get('topic') === to?.url?.searchParams.get('topic')) return;
		sectionChoice = '';
		topicChoice = null;
	});

	async function publish(event: SubmitEvent) {
		event.preventDefault();
		const account = login;
		if (!account || draftLogin !== account || posting || uploading || published !== null) return;
		error = null;
		if (missing) {
			validationAttempted = true;
			if (missing.field === 'body') editor?.focus();
			else (event.currentTarget as HTMLFormElement).querySelector<HTMLElement>(`#discussion-${missing.field}`)?.focus();
			return;
		}
		validationAttempted = false;
		const submittedDraft = draftSnapshot();
		saveCurrentDraft();
		posting = true;
		try {
			const number = await createDiscussion({ title: submittedDraft.title.trim(), body: submittedDraft.body, categoryId });
			if (sameDraft(readDiscussionDraft(account), submittedDraft)) clearDiscussionDraft(account);
			if (!active || login !== account) return;
			published = number;
			void loadOverview();
			await goto(resolve('/d/[number]', { number: String(number) }));
		} catch (err) {
			if (active && login === account) error = err instanceof Error ? err.message : 'Could not publish the discussion.';
		} finally {
			posting = false;
		}
	}
</script>

<svelte:window onpagehide={saveCurrentDraft} />

<svelte:head>
	<title>New discussion · {forumConfig.site.name}</title>
</svelte:head>

{#if !auth.canSignIn || githubOnly}
	<h1 class="text-2xl font-semibold">Start a discussion</h1>
	<a href={githubNewDiscussionUrl(topic ?? undefined)} class="mt-4 inline-flex rounded-lg bg-fd-primary px-4 py-2 text-sm font-semibold text-fd-primary-foreground hover:opacity-90">
		New discussion on GitHub
	</a>
{:else if auth.loading}
	<Loading />
{:else if !auth.signedIn}
	<SignInPrompt action="start a discussion" />
{:else if published !== null}
	<p role="status">Discussion published.</p>
	<a href={resolve('/d/[number]', { number: String(published) })} class="mt-3 inline-block font-medium text-fd-link hover:underline">Open your discussion</a>
{:else if ui.archiveError}
	<p role="alert">Could not load discussion topics.</p>
	<button type="button" onclick={() => loadOverview()} class="mt-2 font-medium text-fd-link hover:underline">Try again</button>
{:else if !ui.categoriesLoaded || ui.bootedFromArchive}
	<Loading />
{:else if !categories.length}
	<p>There are no topics available for your account.</p>
{:else}
	<div class="mx-auto max-w-3xl">
		<div class="mb-6 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
			<h1 class="text-2xl font-semibold tracking-tight">New discussion</h1>
			{#if hasDraft}<p class="text-sm text-fd-muted-foreground">Draft saved in this browser</p>{/if}
		</div>
		<form onsubmit={publish} novalidate class="flex flex-col gap-5">
			<div class="grid max-w-lg gap-4 sm:grid-cols-2">
				{#if groups.length}
					<div>
						<label for="discussion-section" class="mb-1 block text-sm font-medium">Section</label>
						<select id="discussion-section" value={sectionId} required disabled={posting} onchange={(event) => {
							sectionChoice = event.currentTarget.value;
							topicChoice = null;
						}} class="w-full rounded-lg border border-fd-border bg-fd-card px-3 py-2 text-sm">
							<option value="" disabled>Choose a section</option>
							{#each groups as group (group.id)}
								<option value={group.id}>{group.name}</option>
							{/each}
							{#if ungrouped.length}<option value="other">Other topics</option>{/if}
						</select>
					</div>
				{/if}
				<div>
					<label for="discussion-topic" class="mb-1 block text-sm font-medium">Topic</label>
					<select id="discussion-topic" value={categoryId} required disabled={posting || !sectionCategories.length} onchange={(event) => (topicChoice = event.currentTarget.value)} class="w-full rounded-lg border border-fd-border bg-fd-card px-3 py-2 text-sm disabled:opacity-50">
						{#if groups.length}<option value="">Choose a topic</option>{/if}
						{#each sectionCategories as category (category.id)}
							<option value={category.id}>{category.name}</option>
						{/each}
					</select>
				</div>
			</div>
			<div>
				<label for="discussion-title" class="mb-1 block text-sm font-medium">Title</label>
				<input id="discussion-title" bind:value={title} required maxlength="256" class="w-full rounded-lg border border-fd-border bg-fd-card px-3 py-2" />
			</div>
			<MarkdownEditor bind:this={editor} bind:value={body} bind:uploading uploadDisabled={posting} label="Discussion body" rows={12} placeholder="Write your discussion…" />
			{#if error}
				<div class="rounded-lg border border-red-500/30 p-3 text-sm">
					<p role="alert" class="text-red-600 dark:text-red-400">{error}</p>
					{#if selectedCategory}
						<a href={githubNewDiscussionUrl(selectedCategory.slug)} class="mt-2 inline-block font-medium text-fd-link hover:underline">Continue on GitHub</a>
					{/if}
				</div>
			{/if}
			<div class="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
				<p id="discussion-publish-hint" role="status" class="mr-auto text-sm empty:hidden {validationAttempted ? 'text-red-600 dark:text-red-400' : 'text-fd-muted-foreground'}">{!uploading && missing ? missing.message : ''}</p>
				<div class="flex items-center gap-3">
					<a href={resolve('/')} class="rounded-lg px-3 py-2 text-sm text-fd-muted-foreground hover:bg-fd-accent">{hasDraft ? 'Save and close' : 'Cancel'}</a>
					<button type="submit" disabled={posting || uploading} aria-describedby={missing && !uploading ? 'discussion-publish-hint' : undefined} class="rounded-lg bg-fd-primary px-4 py-2 text-sm font-semibold text-fd-primary-foreground hover:opacity-90 disabled:opacity-50">
						{posting ? 'Publishing…' : uploading ? 'Uploading files…' : 'Publish discussion'}
					</button>
				</div>
			</div>
		</form>
	</div>
{/if}
