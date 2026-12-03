<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Loading from '$lib/components/Loading.svelte';
	import { auth } from '$lib/github/auth.svelte';

	let error = $state<string | null>(null);
	let retrying = $state(false);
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

	async function retry() {
		retrying = true;
		try {
			await auth.beginOAuth(new URL(resolve('/auth/callback'), location.href).href, resolve('/'));
		} catch (err) {
			error = err instanceof Error ? err.message : 'GitHub sign-in failed.';
			retrying = false;
		}
	}
</script>

{#if error}
	<div class="rounded-2xl border border-dashed border-fd-border py-16 text-center">
		<p role="alert" class="font-medium text-red-500">{error}</p>
		<div class="mt-3 flex flex-wrap justify-center gap-4 px-3 text-sm">
			{#if auth.oauthAvailable}
				<button type="button" onclick={retry} disabled={retrying} class="font-medium text-fd-link hover:underline disabled:opacity-50">
					{retrying ? 'Opening GitHub…' : 'Sign in again in this browser'}
				</button>
			{/if}
			<a href={resolve('/')} class="text-fd-link hover:underline">Back to the forum</a>
		</div>
	</div>
{:else}
	<Loading />
	<p class="text-center text-sm text-fd-muted-foreground">Completing GitHub sign-in…</p>
{/if}
