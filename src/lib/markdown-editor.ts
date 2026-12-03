export const basicFormats = [
	{ id: 'heading', label: 'Heading', symbol: 'H' },
	{ id: 'bold', label: 'Bold', symbol: 'B' },
	{ id: 'italic', label: 'Italic', symbol: 'I' },
	{ id: 'strike', label: 'Strikethrough', symbol: 'S' },
	{ id: 'quote', label: 'Quote', symbol: '❯' },
	{ id: 'code', label: 'Inline code', symbol: '`…`' },
	{ id: 'codeBlock', label: 'Code block', symbol: '{ }' },
	{ id: 'link', label: 'Link', symbol: 'Link' },
	{ id: 'bulletList', label: 'Bulleted list', symbol: '• List' },
	{ id: 'numberedList', label: 'Numbered list', symbol: '1. List' },
	{ id: 'taskList', label: 'Task list', symbol: '☐ Task' }
] as const;

export const extraFormats = [
	{ id: 'table', label: 'Table', symbol: 'Table' },
	{ id: 'image', label: 'Image', symbol: 'Image' },
	{ id: 'details', label: 'Collapsed section', symbol: 'Details' },
	{ id: 'mention', label: 'Mention', symbol: '@' },
	{ id: 'reference', label: 'Discussion / issue reference', symbol: '#' },
	{ id: 'emoji', label: 'Emoji', symbol: '☺' },
	{ id: 'alert', label: 'Alert', symbol: 'Alert' },
	{ id: 'math', label: 'Math', symbol: 'Math' },
	{ id: 'diagram', label: 'Mermaid diagram', symbol: 'Diagram' },
	{ id: 'geojson', label: 'GeoJSON map', symbol: 'GeoJSON' },
	{ id: 'topojson', label: 'TopoJSON map', symbol: 'TopoJSON' },
	{ id: 'stl', label: 'STL model', symbol: 'STL' },
	{ id: 'footnote', label: 'Footnote', symbol: 'Footnote' },
	{ id: 'subscript', label: 'Subscript', symbol: 'x₂' },
	{ id: 'superscript', label: 'Superscript', symbol: 'x²' },
	{ id: 'horizontalRule', label: 'Horizontal rule', symbol: '―' }
] as const;

export type MarkdownFormat = (typeof basicFormats)[number]['id'] | (typeof extraFormats)[number]['id'];

interface Snippet {
	prefix: string;
	selection: string;
	suffix: string;
}

type Format = (selected: string, document: string, following: string) => Snippet;

function snippet(prefix: string, selection: string, suffix = ''): Snippet {
	return { prefix, selection, suffix };
}

function emphasis(selected: string, marker: string, fallback: string): Snippet {
	const trimmed = selected.trim();
	if (!trimmed) return snippet(selected + marker, fallback, marker);
	const leading = selected.length - selected.trimStart().length;
	return snippet(selected.slice(0, leading) + marker, trimmed, marker + selected.slice(leading + trimmed.length));
}

function linePrefixes(selected: string, prefix: (index: number) => string, example: string): Snippet {
	const lines = (selected || example).split('\n');
	const rest = lines.slice(1).map((line, index) => prefix(index + 1) + line);
	return snippet(prefix(0), [lines[0], ...rest].join('\n'));
}

function backticks(selected: string, minimum: number): string {
	let length = minimum;
	for (const run of selected.matchAll(/`+/g)) length = Math.max(length, run[0].length + 1);
	return '`'.repeat(length);
}

function inlineCode(selected: string): Snippet {
	const fence = backticks(selected, 1);
	const padding = selected.startsWith('`') || selected.endsWith('`') ? ' ' : '';
	return snippet(fence + padding, selected || 'code', padding + fence);
}

function fencedBlock(selected: string, language: string, example: string): Snippet {
	const fence = backticks(selected, 3);
	return snippet(`${fence}${language}\n`, selected || example, `\n${fence}`);
}

function markdownLink(selected: string, prefix: string, label: string): Snippet {
	const url = 'https://example.com';
	if (!selected) return snippet(prefix, label, `](${url})`);
	return snippet(`${prefix}${selected.replaceAll(']', '\\]')}](`, url, ')');
}

function footnote(selected: string, text: string, following: string): Snippet {
	let number = 1;
	for (const note of text.matchAll(/\[\^note-(\d+)\]/g)) number = Math.max(number, Number(note[1]) + 1);
	const reference = `[^note-${number}]`;
	return snippet(`${reference}${following}\n\n${reference}: `, (selected || 'Footnote text').replaceAll('\n', '\n    '));
}

const formats: Record<MarkdownFormat, Format> = {
	heading: (selected) => snippet('## ', selected || 'Heading'),
	bold: (selected) => emphasis(selected, '**', 'bold text'),
	italic: (selected) => emphasis(selected, '*', 'italic text'),
	strike: (selected) => emphasis(selected, '~~', 'strikethrough text'),
	quote: (selected) => linePrefixes(selected, () => '> ', 'Quoted text'),
	code: inlineCode,
	codeBlock: (selected) => fencedBlock(selected, '', 'code'),
	link: (selected) => markdownLink(selected, '[', 'link text'),
	bulletList: (selected) => linePrefixes(selected, () => '- ', 'List item'),
	numberedList: (selected) => linePrefixes(selected, (index) => `${index + 1}. `, 'List item'),
	taskList: (selected) => linePrefixes(selected, () => '- [ ] ', 'Task'),
	table: (selected) => snippet(
		'| ',
		selected.replaceAll('|', '\\|').replaceAll('\n', '<br>') || 'Column 1',
		' | Column 2 |\n| --- | --- |\n| Text | Text |'
	),
	image: (selected) => markdownLink(selected, '![', 'Image description'),
	details: (selected) => snippet('<details>\n<summary>Details</summary>\n\n', selected || 'Details go here.', '\n\n</details>'),
	mention: (selected) => snippet('@', selected.replace(/^@/, '') || 'username'),
	reference: (selected) => snippet('#', selected.replace(/^#/, '') || '123'),
	emoji: (selected) => snippet(':', selected.replace(/^:|:$/g, '') || 'smile', ':'),
	alert: (selected) => {
		const quote = linePrefixes(selected, () => '> ', 'Note text');
		return { ...quote, prefix: `> [!NOTE]\n${quote.prefix}` };
	},
	math: (selected) => snippet('$', selected || 'x^2', '$'),
	diagram: (selected) => fencedBlock(selected, 'mermaid', 'flowchart TD\n  A[Start] --> B[End]'),
	geojson: (selected) => fencedBlock(selected, 'geojson', '{ "type": "Point", "coordinates": [0, 0] }'),
	topojson: (selected) => fencedBlock(selected, 'topojson', '{ "type": "Topology", "objects": { "point": { "type": "Point", "coordinates": [0, 0] } }, "arcs": [] }'),
	stl: (selected) => fencedBlock(selected, 'stl', [
		'solid triangle',
		'  facet normal 0 0 1',
		'    outer loop',
		'      vertex 0 0 0',
		'      vertex 1 0 0',
		'      vertex 0 1 0',
		'    endloop',
		'  endfacet',
		'endsolid triangle'
	].join('\n')),
	footnote,
	subscript: (selected) => snippet('<sub>', selected || 'subscript', '</sub>'),
	superscript: (selected) => snippet('<sup>', selected || 'superscript', '</sup>'),
	horizontalRule: (selected) => snippet(selected ? '---\n\n' : '---', selected)
};

const blocks = new Set<MarkdownFormat>([
	'heading', 'quote', 'codeBlock', 'bulletList', 'numberedList', 'taskList', 'table',
	'details', 'alert', 'diagram', 'geojson', 'topojson', 'stl', 'horizontalRule'
]);

export function formatMarkdown(text: string, start: number, end: number, format: MarkdownFormat) {
	const before = text.slice(0, start);
	const replaceEnd = format === 'footnote' ? text.length : end;
	const after = text.slice(replaceEnd);
	let { prefix, selection, suffix } = formats[format](text.slice(start, end), text, text.slice(end, replaceEnd));

	if (blocks.has(format)) {
		if (before && !before.endsWith('\n\n')) prefix = (before.endsWith('\n') ? '\n' : '\n\n') + prefix;
		if (after && !after.startsWith('\n\n')) suffix += after.startsWith('\n') ? '\n' : '\n\n';
	}

	const selectionStart = before.length + prefix.length;
	const replacement = prefix + selection + suffix;
	return {
		value: before + replacement + after,
		start: selectionStart,
		end: selectionStart + selection.length,
		replaceStart: start,
		replaceEnd,
		replacement
	};
}
