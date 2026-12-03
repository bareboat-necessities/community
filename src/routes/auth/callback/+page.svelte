<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Loading from '$lib/components/Loading.svelte';
	import { auth } from '$lib/github/auth.svelte';

	let error = $state<string | null>(null);
	let started = false;

	$effect(() => {
		if (started) return;
		started = true;
		auth
			.completeOAuth(page.url.searchParams.get('code'), page.url.searchParams.get('state'))
			.then((returnPath) => goto(returnPath, { replaceState: true }))
			.catch((err) => {
				error = err instanceof Error ? err.message : 'GitHub sign-in failed.';
			});
	});
</script>

{#if error}
	<div class="rounded-2xl border border-dashed border-fd-border py-16 text-center">
		<p role="alert" class="font-medium text-red-500">{error}</p>
		<a href={resolve('/')} class="mt-2 inline-block text-sm text-fd-link hover:underline">Back to the forum</a>
	</div>
{:else}
	<Loading />
	<p class="text-center text-sm text-fd-muted-foreground">Completing GitHub sign-in…</p>
{/if}
