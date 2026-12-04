// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	/** "owner/name" injected at build time from GITHUB_REPOSITORY (vite define) */
	const __GF_REPOSITORY__: string;
	/** Public URL prefix used by the static deployment. */
	const __GF_BASE_PATH__: string;

	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
