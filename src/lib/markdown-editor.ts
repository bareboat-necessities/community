export const primaryFormats = [
	{ id: 'bold', label: 'Bold', symbol: 'B' },
	{ id: 'italic', label: 'Italic', symbol: 'I' },
	{ id: 'heading', label: 'Heading', symbol: 'H' },
	{ id: 'link', label: 'Link', symbol: 'Link' }
] as const;

export const secondaryFormats = [
	{ id: 'bulletList', label: 'Bulleted list', symbol: '• List' },
	{ id: 'numberedList', label: 'Numbered list', symbol: '1. List' },
	{ id: 'taskList', label: 'Task list', symbol: '☐ Task' },
	{ id: 'quote', label: 'Quote', symbol: '❯' },
	{ id: 'code', label: 'Inline code', symbol: '`…`' },
	{ id: 'codeBlock', label: 'Code block', symbol: '{ }' },
	{ id: 'strike', label: 'Strikethrough', symbol: 'S' }
] as const;

export const basicFormats = [...primaryFormats, ...secondaryFormats] as const;

export const pickerFormats = [
	{ id: 'emoji', label: 'Emoji' },
	{ id: 'alert', label: 'Alert' }
] as const;

export const extraFormatGroups = [
	{
		title: 'Content',
		formats: [
			{ id: 'table', label: 'Table', symbol: 'Table' },
			{ id: 'image', label: 'Image URL', symbol: 'Image' },
			{ id: 'details', label: 'Collapsed section', symbol: 'Details' },
			{ id: 'horizontalRule', label: 'Horizontal rule', symbol: '―' }
		]
	},
	{
		title: 'References',
		formats: [
			{ id: 'mention', label: 'Mention', symbol: '@' },
			{ id: 'reference', label: 'Discussion / issue reference', symbol: '#' },
			{ id: 'footnote', label: 'Footnote', symbol: 'Footnote' }
		]
	},
	{
		title: 'Technical',
		formats: [
			{ id: 'math', label: 'Math', symbol: 'Math' },
			{ id: 'subscript', label: 'Subscript', symbol: 'x₂' },
			{ id: 'superscript', label: 'Superscript', symbol: 'x²' },
			{ id: 'diagram', label: 'Mermaid diagram', symbol: 'Diagram' },
			{ id: 'geojson', label: 'GeoJSON map', symbol: 'GeoJSON' },
			{ id: 'topojson', label: 'TopoJSON map', symbol: 'TopoJSON' },
			{ id: 'stl', label: 'STL model', symbol: 'STL' }
		]
	}
] as const;

type ExtraFormat = (typeof extraFormatGroups)[number]['formats'][number];
export const extraFormats = [...pickerFormats, ...extraFormatGroups.flatMap<ExtraFormat>(({ formats }) => formats)];
export type MarkdownFormat = (typeof basicFormats)[number]['id'] | (typeof extraFormats)[number]['id'];

export const alertTypes = [
	{ id: 'NOTE', label: 'Note', description: 'Information readers should know.' },
	{ id: 'TIP', label: 'Tip', description: 'Helpful advice for completing a task.' },
	{ id: 'IMPORTANT', label: 'Important', description: 'Essential information for completing a task.' },
	{ id: 'WARNING', label: 'Warning', description: 'Urgent information that needs immediate attention.' },
	{ id: 'CAUTION', label: 'Caution', description: 'Risks or potential negative outcomes.' }
] as const;

export type GitHubAlertType = (typeof alertTypes)[number]['id'];

export const emojiGroups = [
	{
		title: 'Reactions',
		emoji: [
			{ shortcode: 'smile', glyph: '😄', name: 'Smile' },
			{ shortcode: 'joy', glyph: '😂', name: 'Tears of joy' },
			{ shortcode: 'laughing', glyph: '😆', name: 'Laughing' },
			{ shortcode: 'wink', glyph: '😉', name: 'Wink' },
			{ shortcode: 'heart_eyes', glyph: '😍', name: 'Heart eyes' },
			{ shortcode: 'thinking', glyph: '🤔', name: 'Thinking' },
			{ shortcode: 'confused', glyph: '😕', name: 'Confused' },
			{ shortcode: 'sweat_smile', glyph: '😅', name: 'Smiling with sweat' },
			{ shortcode: 'cry', glyph: '😢', name: 'Crying' },
			{ shortcode: 'sunglasses', glyph: '😎', name: 'Sunglasses' }
		]
	},
	{
		title: 'Feedback',
		emoji: [
			{ shortcode: 'thumbsup', glyph: '👍', name: 'Thumbs up' },
			{ shortcode: 'thumbsdown', glyph: '👎', name: 'Thumbs down' },
			{ shortcode: 'heart', glyph: '❤️', name: 'Heart' },
			{ shortcode: 'tada', glyph: '🎉', name: 'Celebration' },
			{ shortcode: 'eyes', glyph: '👀', name: 'Eyes' },
			{ shortcode: 'wave', glyph: '👋', name: 'Wave hello' },
			{ shortcode: 'pray', glyph: '🙏', name: 'Folded hands' },
			{ shortcode: 'clap', glyph: '👏', name: 'Clapping hands' },
			{ shortcode: 'white_check_mark', glyph: '✅', name: 'Check mark' },
			{ shortcode: 'warning', glyph: '⚠️', name: 'Warning' },
			{ shortcode: 'x', glyph: '❌', name: 'Cross mark' }
		]
	},
	{
		title: 'Objects',
		emoji: [
			{ shortcode: 'bulb', glyph: '💡', name: 'Light bulb' },
			{ shortcode: 'memo', glyph: '📝', name: 'Memo' },
			{ shortcode: 'wrench', glyph: '🔧', name: 'Wrench' },
			{ shortcode: 'gear', glyph: '⚙️', name: 'Gear' },
			{ shortcode: 'bug', glyph: '🐛', name: 'Bug' },
			{ shortcode: 'camera', glyph: '📷', name: 'Camera' },
			{ shortcode: 'paperclip', glyph: '📎', name: 'Paperclip' },
			{ shortcode: 'link', glyph: '🔗', name: 'Link' },
			{ shortcode: 'rocket', glyph: '🚀', name: 'Rocket' }
		]
	},
	{
		title: 'Marine',
		emoji: [
			{ shortcode: 'anchor', glyph: '⚓', name: 'Anchor' },
			{ shortcode: 'sailboat', glyph: '⛵', name: 'Sailboat' },
			{ shortcode: 'ocean', glyph: '🌊', name: 'Water wave' },
			{ shortcode: 'compass', glyph: '🧭', name: 'Compass' },
			{ shortcode: 'world_map', glyph: '🗺️', name: 'Map' },
			{ shortcode: 'fish', glyph: '🐟', name: 'Fish' },
			{ shortcode: 'whale', glyph: '🐳', name: 'Spouting whale' },
			{ shortcode: 'dolphin', glyph: '🐬', name: 'Dolphin' }
		]
	}
] as const;

export interface MarkdownFormatOptions {
	alertType?: GitHubAlertType;
	emoji?: string;
	mention?: string;
}

interface Snippet {
	prefix: string;
	selection: string;
	suffix: string;
}

type Format = (selected: string, document: string, following: string, options: MarkdownFormatOptions) => Snippet;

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
	emoji: (selected, _document, _following, { emoji }) => {
		if (emoji) return snippet(`:${emoji}:`, '');
		return snippet(':', selected.replace(/^:|:$/g, '') || 'smile', ':');
	},
	alert: (selected, _document, _following, { alertType = 'NOTE' }) => {
		const label = alertType[0] + alertType.slice(1).toLowerCase();
		const quote = linePrefixes(selected, () => '> ', `${label} text`);
		return { ...quote, prefix: `> [!${alertType}]\n${quote.prefix}` };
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

export function formatMarkdown(text: string, start: number, end: number, format: MarkdownFormat, options: MarkdownFormatOptions = {}) {
	const before = text.slice(0, start);
	const replaceEnd = format === 'footnote' ? text.length : end;
	const after = text.slice(replaceEnd);
	let { prefix, selection, suffix } = formats[format](text.slice(start, end), text, text.slice(end, replaceEnd), options);
	if (format === 'mention' && options.mention) {
		const leadingSpace = /[\p{L}\p{N}_@-]$/u.test(before) ? ' ' : '';
		const trailingSpace = !after || /^[\p{L}\p{N}_@-]/u.test(after) ? ' ' : '';
		prefix = `${leadingSpace}@${options.mention}${trailingSpace}`;
		selection = '';
	}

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

/** Find a partially typed mention, searching before the caret and replacing the whole username. */
export function activeMention(text: string, caret: number): { start: number; end: number; query: string } | null {
	const prefix = /(?:^|[^\p{L}\p{M}\p{N}_.@\\-])@([a-zA-Z\d-]{0,39})$/u.exec(text.slice(0, caret));
	if (!prefix) return null;

	const query = prefix[1];
	const suffix = /^[a-z\d-]*/i.exec(text.slice(caret))![0];
	const login = query + suffix;
	const end = caret + suffix.length;
	if (login.length > 39 || login.startsWith('-') || /^[\p{L}\p{M}\p{N}_@/]/u.test(text.slice(end))) return null;

	return { start: caret - query.length - 1, end, query };
}

/** Use the current selection or extend a caret inside a partially typed mention. */
export function mentionSelection(text: string, start: number, end: number) {
	const mention = start === end ? activeMention(text, start) : null;
	start = mention?.start ?? start;
	end = mention?.end ?? end;
	const query = text.slice(start, end).trim().replace(/^@/, '');
	return { start, end, query: /^[a-z\d-]{0,39}$/i.test(query) ? query : '' };
}
