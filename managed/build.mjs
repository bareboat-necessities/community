import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { rolldown } from 'rolldown';
import { readForumOperations } from './build-operations.mjs';
import { shellBase } from './requests.js';

const outcome = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], {
	stdio: 'inherit',
	env: {
		...process.env, BASE_PATH: shellBase, FORUM_CONFIG: 'forum.config.ts', GITHUB_REPOSITORY: '',
		VITE_DISCUSSIONS_REPOSITORY: '', VITE_GITHUB_APP_CLIENT_ID: '', VITE_GITHUB_OAUTH_PROXY_URL: '', VITE_DISCUSSIONS_ATTACHMENT_URL: ''
	}
});
if (outcome.status !== 0) throw new Error('The managed frontend build did not complete.');

/** @type {Record<string, string|undefined>} */
const types = { '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
/** @type {Record<string, {type: string, base64: string}>} */
const assets = Object.create(null);
for (const file of await readdir('build/_app', { recursive: true, withFileTypes: true })) {
	if (!file.isFile()) continue;
	const path = join(file.parentPath, file.name);
	const type = types[file.name.slice(file.name.lastIndexOf('.'))];
	if (!type) throw new Error(`Unknown asset type: ${file.name}`);
	assets[`/${path.slice('build/'.length)}`] = { type, base64: (await readFile(path)).toString('base64') };
}
const shell = await readFile('build/404.html', 'utf8');
if (!shell.includes(`base: "${shellBase}"`) || !shell.includes('</head>')) throw new Error('The forum shell needs its mount path placeholder.');

const generated = 'managed/generated-entry.js';
await writeFile(generated, `import { createWorker } from './worker.js';\nexport default createWorker(${JSON.stringify({ assets, shell, operations: readForumOperations() })});\n`);
try {
	await mkdir('dist/server', { recursive: true });
	const bundle = await rolldown({ input: generated, platform: 'browser' });
	try {
		await bundle.write({ file: 'dist/server/index.js', format: 'esm', minify: true, sourcemap: false });
	} finally {
		await bundle.close();
	}
} finally {
	await rm(generated);
}

// Sites deployment copies this manifest. Plain Workers deployments omit it.
try {
	await mkdir('dist/.openai', { recursive: true });
	await copyFile('.openai/hosting.json', 'dist/.openai/hosting.json');
} catch (error) {
	if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error;
}
