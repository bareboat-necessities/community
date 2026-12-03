<script lang="ts">
	import { forumConfig, githubNewDiscussionUrl } from '$lib/config';
</script>

<svelte:head>
	<title>New discussion · {forumConfig.site.name}</title>
</svelte:head>

<h1 class="text-2xl font-semibold">Start a discussion</h1>
<p class="mt-2 text-fd-muted-foreground">Use your GitHub account to start a discussion with the community.</p>
<a href={githubNewDiscussionUrl()} class="mt-4 inline-flex rounded-lg bg-fd-primary px-4 py-2 text-sm font-semibold text-fd-primary-foreground hover:opacity-90">
	New discussion on GitHub
</a>
