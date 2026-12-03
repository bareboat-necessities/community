/** GitHub's rendered mention links distinguish actual tags from plain Markdown text. */
export function mentionsUser(html: string, login: string): boolean {
	if (!html.includes('user-mention')) return false;
	const account = login.toLowerCase();
	const template = document.createElement('template');
	template.innerHTML = html;
	return Array.from(template.content.querySelectorAll('a.user-mention[data-hovercard-type="user"][href]')).some((link) =>
		link.getAttribute('href')!.toLowerCase() === `https://github.com/${account}` &&
		link.textContent!.toLowerCase() === `@${account}` &&
		!link.closest('code, pre')
	);
}
