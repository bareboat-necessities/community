import tailwindcss from '@tailwindcss/vite';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { existsSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { defineConfig } from 'vite';

const repository = process.env.GITHUB_REPOSITORY ?? '';
const [owner, name] = repository.split('/');
const configuredBase = process.env.BASE_PATH?.trim();
const inferredBase = process.env.GITHUB_ACTIONS === 'true' && owner && name &&
	name.toLowerCase() !== `${owner.toLowerCase()}.github.io` ? `/${name}` : '';
const base = configuredBase === '/' ? '' : configuredBase || inferredBase;

const configName = process.env.FORUM_CONFIG?.trim() || 'forum.config.ts';
const configFile = resolve(configName);
const configPath = relative(process.cwd(), configFile);
if (isAbsolute(configName) || configPath.startsWith(`..${sep}`) || !configName.endsWith('.ts') || !existsSync(configFile)) {
	throw new Error('FORUM_CONFIG must point to an existing TypeScript file inside the project.');
}

export default defineConfig({
	define: {
		__GF_REPOSITORY__: JSON.stringify(repository),
		__GF_BASE_PATH__: JSON.stringify(base)
	},
	plugins: [
		tailwindcss(),
		sveltekit({
			alias: { '$forum-config': configFile },
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) => filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},

			// Static SPA build for GitHub Pages: every non-prerendered URL is
			// served by the 404.html fallback, which boots the client router.
			adapter: adapter({
				fallback: '404.html'
			}),

			paths: {
				base: base as '' | `/${string}`
			}
		})
	]
});
