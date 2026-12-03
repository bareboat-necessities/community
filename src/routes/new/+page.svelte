<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Loading from '$lib/components/Loading.svelte';
	import MarkdownEditor from '$lib/components/MarkdownEditor.svelte';
	import SignInPrompt from '$lib/components/SignInPrompt.svelte';
	import { forumConfig, githubNewDiscussionUrl } from '$lib/config';
	import { createDiscussion } from '$lib/github/api';
	import { auth } from '$lib/github/auth.svelte';
	import { loadOverview, postableCategories, ui } from '$lib/ui.svelte';

	let title = $state('');
	let body = $state('');
	let categoryId = $state('');
	let posting = $state(false);
	let published = $state<number | null>(null);
	let error = $state<string | null>(null);

	const topic = $derived(page.url.searchParams.get('topic'));
	const poll = $derived(topic === 'polls');
	const categories = $derived(postableCategories().filter((category) => category.slug !== 'polls'));

	$effect(() => {
		if (categories.some((category) => category.id === categoryId)) return;
		categoryId = (categories.find((category) => category.slug === topic) ?? categories[0])?.id ?? '';
	});

	async function publish(event: SubmitEvent) {
		event.preventDefault();
		if (!auth.signedIn || posting || published !== null || !title.trim() || !body.trim()) return;
		if (!categories.some((category) => category.id === categoryId)) return;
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
			<div>
				<label for="discussion-topic" class="mb-1 block text-sm font-medium">Topic</label>
				<select id="discussion-topic" bind:value={categoryId} required class="w-full rounded-lg border border-fd-border bg-fd-card px-3 py-2 text-sm sm:max-w-xs">
					{#each categories as category (category.id)}
						<option value={category.id}>{category.name}</option>
					{/each}
				</select>
			</div>
			<div>
				<label for="discussion-title" class="mb-1 block text-sm font-medium">Title</label>
				<input id="discussion-title" bind:value={title} required maxlength="256" class="w-full rounded-lg border border-fd-border bg-fd-card px-3 py-2" />
			</div>
			<MarkdownEditor bind:value={body} label="Discussion body" rows={12} placeholder="Write your discussion…" />
			{#if error}
				<p role="alert" class="rounded-lg border border-red-500/30 p-3 text-sm text-red-600 dark:text-red-400">{error}</p>
			{/if}
			<div class="flex flex-wrap items-center justify-end gap-3">
				<a href={resolve('/')} class="rounded-lg px-3 py-2 text-sm text-fd-muted-foreground hover:bg-fd-accent">Cancel</a>
				<button type="submit" disabled={posting || !categoryId || !title.trim() || !body.trim()} class="rounded-lg bg-fd-primary px-4 py-2 text-sm font-semibold text-fd-primary-foreground hover:opacity-90 disabled:opacity-50">
					{posting ? 'Publishing…' : 'Publish discussion'}
				</button>
			</div>
		</form>
	</div>
{/if}
