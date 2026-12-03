<script lang="ts">
	import { afterNavigate, goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Loading from '$lib/components/Loading.svelte';
	import MarkdownEditor from '$lib/components/MarkdownEditor.svelte';
	import SignInPrompt from '$lib/components/SignInPrompt.svelte';
	import { forumConfig, githubNewDiscussionUrl } from '$lib/config';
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

	const topic = $derived(page.url.searchParams.get('topic'));
	const poll = $derived(topic === 'polls');
	const categories = $derived(postableCategories().filter((category) => category.slug !== 'polls'));
	const { groups, ungrouped } = $derived(groupCategories(categories, ui.sections));
	const initialCategory = $derived(categories.find((category) => category.slug === topic));
	const initialSection = $derived.by(() => {
		if (!initialCategory) return '';
		return groups.find((group) => group.categories.includes(initialCategory))?.id ?? 'other';
	});
	const sectionId = $derived(
		groups.some((group) => group.id === sectionChoice) || (sectionChoice === 'other' && ungrouped.length)
			? sectionChoice
			: initialSection
	);
	const sectionCategories = $derived.by(() => {
		if (!groups.length) return categories;
		if (sectionId === 'other') return ungrouped;
		return groups.find((group) => group.id === sectionId)?.categories ?? [];
	});
	const categoryId = $derived.by(() => {
		if (groups.length && topicChoice === '') return '';
		const preferredTopic = sectionCategories.find((category) => category.id === (topicChoice ?? initialCategory?.id));
		if (preferredTopic) return preferredTopic.id;
		return !groups.length || sectionCategories.length === 1 ? sectionCategories[0]?.id ?? '' : '';
	});

	afterNavigate(({ from, to }) => {
		if (from?.url?.searchParams.get('topic') === to?.url?.searchParams.get('topic')) return;
		sectionChoice = '';
		topicChoice = null;
	});

	async function publish(event: SubmitEvent) {
		event.preventDefault();
		if (!auth.signedIn || posting || uploading || published !== null || !title.trim() || !body.trim()) return;
		if (!categoryId || !sectionCategories.some((category) => category.id === categoryId)) return;
		posting = true;
		error = null;
		try {
			const number = await createDiscussion({ title: title.trim(), body, categoryId });
			published = number;
			void loadOverview();
			await goto(resolve('/d/[number]', { number: String(number) }));
		} catch (err) {
			error = err instanceof Error ? err.message : 'Could not publish the discussion.';
		} finally {
			posting = false;
		}
	}
</script>

<svelte:head>
	<title>New discussion · {forumConfig.site.name}</title>
</svelte:head>

{#if !auth.canSignIn || poll}
	<h1 class="text-2xl font-semibold">{poll ? 'Create a poll' : 'Start a discussion'}</h1>
	<a href={githubNewDiscussionUrl(poll ? 'polls' : undefined)} class="mt-4 inline-flex rounded-lg bg-fd-primary px-4 py-2 text-sm font-semibold text-fd-primary-foreground hover:opacity-90">
		{poll ? 'Create a poll on GitHub' : 'New discussion on GitHub'}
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
		<h1 class="mb-6 text-2xl font-semibold tracking-tight">New discussion</h1>
		<form onsubmit={publish} class="flex flex-col gap-5">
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
			<MarkdownEditor bind:value={body} bind:uploading uploadDisabled={posting} label="Discussion body" rows={12} placeholder="Write your discussion…" />
			{#if error}
				<p role="alert" class="rounded-lg border border-red-500/30 p-3 text-sm text-red-600 dark:text-red-400">{error}</p>
			{/if}
			<div class="flex flex-wrap items-center justify-end gap-3">
				<a href={resolve('/')} class="rounded-lg px-3 py-2 text-sm text-fd-muted-foreground hover:bg-fd-accent">Cancel</a>
				<button type="submit" disabled={posting || uploading || !categoryId || !title.trim() || !body.trim()} class="rounded-lg bg-fd-primary px-4 py-2 text-sm font-semibold text-fd-primary-foreground hover:opacity-90 disabled:opacity-50">
					{posting ? 'Publishing…' : 'Publish discussion'}
				</button>
			</div>
		</form>
	</div>
{/if}
