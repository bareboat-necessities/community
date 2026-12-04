const defaultSource = 'https://github.com/bareboat-necessities/community';

/** @typedef {{SOURCE_URL?: string}} PageSettings */
/** @typedef {{id: number, accountLogin: string}} Installation */
/** @typedef {Pick<import('./github.js').Repository, 'id'|'owner'|'name'>} Repository */
const htmlEntities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** @param {PageSettings} env */
export function sourceUrl(env) {
	const target = env.SOURCE_URL;
	return typeof target === 'string' && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+(?:\/tree\/[\w.-]+)?$/.test(target) ? target : defaultSource;
}

/** @param {unknown} value */
export function escapeHtml(value) {
	return String(value).replace(/[&<>"']/g, (character) => htmlEntities[/** @type {keyof typeof htmlEntities} */ (character)]);
}

/** @param {PageSettings} env @param {string} title @param {string} content @param {number} [status] */
export function page(env, title, content, status = 200) {
	const source = sourceUrl(env);
	return new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · Discussion Kit Forums</title>
<style>
:root{color-scheme:light dark;--ink:#193242;--muted:#475f6c;--paper:#f2f6f6;--card:#fff;--line:#d2e1e2;--accent:#165d56;--label:#fff}
@media(prefers-color-scheme:dark){:root{--ink:#e1edee;--muted:#b4c8ca;--paper:#111d24;--card:#192a33;--line:#36505a;--accent:#91ded2;--label:#152b30}}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:1rem/1.6 system-ui,sans-serif}header,main,footer{width:min(44rem,calc(100% - 2rem));margin:auto}header{padding:1.25rem 0;border-bottom:1px solid var(--line)}header a{font-weight:700;text-decoration:none;color:var(--ink)}main{margin-top:clamp(2rem,8vw,4rem);background:var(--card);border:1px solid var(--line);border-radius:1.15rem;padding:clamp(1.25rem,5vw,2.75rem)}h1{font-size:clamp(1.65rem,5vw,2.6rem);line-height:1.15;letter-spacing:-.04em;margin:0 0 1rem}h2{font-size:1.2rem;margin:2rem 0 .5rem}p{color:var(--muted);margin:.6rem 0 1rem}a{color:var(--accent)}.action,button{display:inline-block;border:0;border-radius:.55rem;background:var(--accent);color:var(--label);text-decoration:none;font:inherit;font-weight:650;padding:.65rem .95rem;cursor:pointer}.repo{margin:.6rem 0;padding:.7rem .8rem;border:1px solid var(--line);border-radius:.55rem}.repo label{display:block;cursor:pointer;overflow-wrap:anywhere}.repo input{margin-right:.45rem}.actions{display:flex;flex-wrap:wrap;gap:.8rem;align-items:center;margin-top:1.25rem}footer{padding:1.5rem 0;display:flex;flex-wrap:wrap;gap:1rem;font-size:.875rem}a:focus-visible,button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
</style></head><body><header><a href="/">Discussion Kit Forums</a></header>
<main><h1>${escapeHtml(title)}</h1>${content}</main>
<footer><a href="/privacy">Privacy</a><a href="${source}">Source · GPLv3</a><a href="${defaultSource}/issues">Support</a></footer></body></html>`, {
		status,
		headers: {
			'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
			'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
			'Referrer-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff'
		}
	});
}

/** @param {PageSettings} env @param {string|null} installUrl */
export function homePage(env, installUrl) {
	return page(env, 'A forum for GitHub Discussions', `<p>Connect a public repository with Discussions enabled. Members sign in with GitHub and can post or reply from the forum.</p>
	${installUrl ? `<div class="actions"><a class="action" href="${escapeHtml(installUrl)}">Install on GitHub</a><a href="/setup">Connect an existing installation</a></div>` : '<p>New installations will open once GitHub setup is complete.</p>'}<p><a href="${defaultSource}#set-up-a-forum">Self-host the forum</a></p>`);
}

/** @param {PageSettings} env @param {string} login @param {Installation[]} installations @param {number|null} selected @param {Repository[]} repositories */
export function setupPage(env, login, installations, selected, repositories) {
	const choices = installations.map(({ id, accountLogin }) => `<li><a href="/setup?installation_id=${id}">${escapeHtml(accountLogin)}</a></li>`).join('');
	const options = repositories.map(({ id, owner, name }, index) => `<div class="repo"><label><input name="repositoryId" type="radio" value="${id}" required ${index === 0 ? 'checked' : ''}>${escapeHtml(`${owner}/${name}`)}</label></div>`).join('');
	const content = selected
		? options ? `<form method="post" action="/setup"><input type="hidden" name="installationId" value="${selected}">${options}<div class="actions"><button type="submit">Open forum</button><a href="/setup">Change installation</a></div></form>`
			: '<p>No public Discussions repositories you administer are available in this installation.</p><a href="/setup">Choose another installation</a>'
		: choices ? `<p>Choose the GitHub account that installed the app.</p><ul>${choices}</ul>` : '<p>No installation is available to your GitHub account yet.</p><a href="/">Install the app on GitHub</a>';
	return page(env, 'Connect a Discussions repository', `<p>Signed in as @${escapeHtml(login)}.</p>${content}`);
}

/** @param {PageSettings} env */
export function privacyPage(env) {
	return page(env, 'Privacy', `<p>Discussion Kit Forums connects public GitHub Discussions repositories. GitHub sign-in provides your account identifier, username, display name, and profile image. The service uses this information to identify your session and send the discussion requests you make.</p>
<h2>What the service stores</h2><p>A short-lived cookie identifies your session. The service stores encrypted GitHub session credentials for up to 30 days and keeps a record of the repository and installation that power each forum. OAuth setup records expire after 10 minutes. The service does not host uploads or archive discussion content. Your forum interactions are sent to GitHub. Your browser may keep local drafts, preferences, and read status.</p>
<h2>Managing your data</h2><p>Signing out ends the forum session. You can also revoke the app from your <a href="https://github.com/settings/apps/authorizations">GitHub settings</a>. Removing the installation disables its hosted forums. For privacy or removal requests, contact the maintainers through the repository’s <a href="${defaultSource}/security/policy">private reporting guidance</a>.</p>`);
}
