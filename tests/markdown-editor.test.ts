import { describe, expect, it } from 'vitest';
import { activeMention, alertTypes, basicFormats, extraFormats, formatMarkdown, mentionSelection, type MarkdownFormat } from '../src/lib/markdown-editor';

describe('formatMarkdown', () => {
	it.each([...basicFormats, ...extraFormats])('inserts an editable $label starter', ({ id }) => {
		const edit = formatMarkdown('', 0, 0, id);
		expect(edit.value).toBe(edit.replacement);
		expect(edit.value).not.toBe('');
		expect(edit.replaceStart).toBe(0);
		expect(edit.replaceEnd).toBe(0);
		if (id === 'horizontalRule') expect(edit.start).toBe(edit.end);
		else expect(edit.end).toBeGreaterThan(edit.start);
	});

	it.each<[MarkdownFormat, string, string]>([
		['heading', 'Topic', '## Topic'],
		['bold', '  my **topic** ', '  **my **topic**** '],
		['italic', 'my topic', '*my topic*'],
		['strike', 'my topic', '~~my topic~~'],
		['quote', 'First\nSecond', '> First\n> Second'],
		['code', 'end`', '`` end` ``'],
		['code', '`start', '`` `start ``'],
		['code', 'tail -f', '`tail -f`'],
		['codeBlock', '```\ntext\n```', '````\n```\ntext\n```\n````'],
		['bulletList', 'First\nSecond', '- First\n- Second'],
		['numberedList', 'First\nSecond', '1. First\n2. Second'],
		['taskList', 'First\nSecond', '- [ ] First\n- [ ] Second'],
		['table', 'A | B\nC', '| A \\| B<br>C | Column 2 |\n| --- | --- |\n| Text | Text |'],
		['details', 'Text', '<details>\n<summary>Details</summary>\n\nText\n\n</details>'],
		['mention', '@user', '@user'],
		['reference', '#42', '#42'],
		['emoji', ':wave:', ':wave:'],
		['alert', 'First\nSecond', '> [!NOTE]\n> First\n> Second'],
		['math', 'a = b', '$a = b$'],
		['diagram', 'flowchart TD\n  A --> B', '```mermaid\nflowchart TD\n  A --> B\n```'],
		['geojson', '{ "type": "Point", "coordinates": [0, 0] }', '```geojson\n{ "type": "Point", "coordinates": [0, 0] }\n```'],
		['topojson', '{ "type": "Topology" }', '```topojson\n{ "type": "Topology" }\n```'],
		['stl', 'solid triangle\nendsolid triangle', '```stl\nsolid triangle\nendsolid triangle\n```'],
		['subscript', '2', '<sub>2</sub>'],
		['superscript', '2', '<sup>2</sup>'],
		['horizontalRule', 'Text', '---\n\nText']
	])('produces %s Markdown for a selection', (format, text, expected) => {
		expect(formatMarkdown(text, 0, text.length, format).value).toBe(expected);
	});

	it('keeps surrounding content and selects the Markdown label or URL to edit', () => {
		const link = formatMarkdown('a b] c', 2, 4, 'link');
		expect(link.value).toBe('a [b\\]](https://example.com) c');
		expect(link.value.slice(link.start, link.end)).toBe('https://example.com');
		expect(link).toMatchObject({ replaceStart: 2, replaceEnd: 4, replacement: '[b\\]](https://example.com)' });

		const image = formatMarkdown('a c', 2, 2, 'image');
		expect(image.value).toBe('a ![Image description](https://example.com)c');
		expect(image.value.slice(image.start, image.end)).toBe('Image description');
	});

	it('inserts the chosen emoji shortcode and puts the caret after it', () => {
		const emoji = formatMarkdown('A boat awaits.', 2, 6, 'emoji', { emoji: 'sailboat' });
		expect(emoji.value).toBe('A :sailboat: awaits.');
		expect(emoji).toMatchObject({ start: 12, end: 12, replaceStart: 2, replaceEnd: 6, replacement: ':sailboat:' });
	});

	it.each([
		['', '', '@Alice '],
		['Before ', ', after', '@Alice'],
		['Before', 'after', ' @Alice ']
	])('inserts a picked mention at the saved range between %j and %j', (before, after, replacement) => {
		const start = before.length;
		const edit = formatMarkdown(`${before}@alice${after}`, start, start + 6, 'mention', { mention: 'Alice' });
		expect(edit.value).toBe(before + replacement + after);
		expect(edit.start).toBe(start + replacement.length);
		expect(edit.end).toBe(edit.start);
	});

	it.each(alertTypes)('inserts a $label alert with editable text', ({ id, label }) => {
		const alert = formatMarkdown('', 0, 0, 'alert', { alertType: id });
		expect(alert.value).toBe(`> [!${id}]\n> ${label} text`);
		expect(alert.value.slice(alert.start, alert.end)).toBe(`${label} text`);
	});

	it('formats the selected alert text across lines and preserves the surrounding draft', () => {
		const alert = formatMarkdown('Before\nFirst\nSecond\nAfter', 7, 19, 'alert', { alertType: 'CAUTION' });
		expect(alert.value).toBe('Before\n\n> [!CAUTION]\n> First\n> Second\n\nAfter');
		expect(alert.value.slice(alert.start, alert.end)).toBe('First\n> Second');
	});

	it.each([
		['Before ', ' after', '\n\n', '\n\n'],
		['Before\n', '\nafter', '\n', '\n'],
		['Before\n\n', '\n\nafter', '', '']
	])('spaces a block after %j and before %j', (before, after, paddingBefore, paddingAfter) => {
		const edit = formatMarkdown(before + 'mid' + after, before.length, before.length + 3, 'heading');
		expect(edit.value).toBe(before + paddingBefore + '## mid' + paddingAfter + after);
		expect(edit.value.slice(edit.start, edit.end)).toBe('mid');
	});

	it('adds a new footnote after the document while keeping the reference in the paragraph', () => {
		const before = 'Existing[^note-2], updated ';
		const after = ' in the paragraph.\n\n[^note-2]: Example';
		const text = before + 'first\nsecond' + after;
		const edit = formatMarkdown(text, before.length, before.length + 'first\nsecond'.length, 'footnote');
		expect(edit.value).toBe(before + '[^note-3]' + after + '\n\n[^note-3]: first\n    second');
		expect(edit.value.slice(edit.start, edit.end)).toBe('first\n    second');
		expect(edit.replaceEnd).toBe(text.length);
	});
});

describe('mentionSelection', () => {
	it('finds a partially typed mention even if the caret is inside the username', () => {
		expect(mentionSelection('Hi @alice!', 6, 6)).toEqual({ start: 3, end: 9, query: 'alice' });
		expect(mentionSelection('@', 1, 1)).toEqual({ start: 0, end: 1, query: '' });
	});

	it('preserves an explicit selection and ignores email addresses and non-login search text', () => {
		expect(mentionSelection('Hi @Alice!', 3, 9)).toEqual({ start: 3, end: 9, query: 'Alice' });
		expect(mentionSelection('user@sample.test', 11, 11)).toEqual({ start: 11, end: 11, query: '' });
		expect(mentionSelection('some words', 0, 10)).toEqual({ start: 0, end: 10, query: '' });
	});
});

describe('activeMention', () => {
	it.each([
		['@|', '', ''],
		['Hi @al|', 'al', 'al'],
		['Check 🚀 (@Sa|m-42), please.', 'Sa', 'Sam-42'],
		['Hello\n@a-|', 'a-', 'a-'],
		[`@${'a'.repeat(39)}|`, 'a'.repeat(39), 'a'.repeat(39)]
	])('finds the complete token at the caret in %j', (draft, query, login) => {
		const caret = draft.indexOf('|');
		const text = draft.replace('|', '');
		const start = text.indexOf('@');
		expect(activeMention(text, caret)).toEqual({ start, end: start + login.length + 1, query });
	});

	it.each([
		'@alice |',
		'@alice\n|',
		'user@example|.org',
		'@@ali|',
		'@|@alice',
		'\\@ali|',
		'é@ali|',
		'e\u0301@ali|',
		'@al|ice_co',
		'@org|/team',
		'@-ali|',
		`@${'a'.repeat(39)}|b`,
		'no mention |here'
	])('does not suggest a mention at the caret in %j', (draft) => {
		const caret = draft.indexOf('|');
		expect(activeMention(draft.replace('|', ''), caret)).toBeNull();
	});
});
