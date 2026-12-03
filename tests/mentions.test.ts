import { describe, expect, it } from 'vitest';
import { mentionsUser } from '$lib/github/mentions';

const tag = '<a class="user-mention notranslate" data-hovercard-type="user" href="https://github.com/ALICE">@Alice</a>';

describe('mentionsUser', () => {
	it('accepts a GitHub-rendered direct mention without regard to account case', () => {
		expect(mentionsUser(`<p>Please ask ${tag}.</p>`, 'aLiCe')).toBe(true);
	});

	it.each([
		'@Alice',
		'<a href="https://github.com/Alice">@Alice</a>',
		tag.replace('data-hovercard-type="user"', ''),
		tag.replace('github.com/ALICE', 'other.example/ALICE'),
		tag.replace('github.com/ALICE', 'github.com/ALICE-OTHER'),
		tag.replace('@Alice', '@Alice-team'),
		`<pre><code>${tag}</code></pre>`
	])('ignores plain text, ordinary links, near matches and code examples', (html) => {
		expect(mentionsUser(html, 'alice')).toBe(false);
	});
});
