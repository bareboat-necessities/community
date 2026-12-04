import { describe, expect, it } from 'vitest';
import type { Category } from '../src/lib/github/types';
import { groupCategories, orderCategories } from '../src/lib/sections';

function category(slug: string): Category {
	return { id: `id-${slug}`, name: slug, slug, description: null, emojiHTML: '', isAnswerable: false };
}

describe('groupCategories', () => {
	it('preserves the section and topic order after filtering unavailable topics', () => {
		const ideas = category('ideas');
		const general = category('general');
		const questions = category('q-a');
		const other = category('custom');

		expect(groupCategories([other, general, questions, ideas], [
			{ name: 'Polls', categorySlugs: ['polls'] },
			{ name: 'Applications', categorySlugs: ['ideas', 'general'] },
			{ name: 'Developers', categorySlugs: ['general', 'q-a'] }
		])).toEqual({
			groups: [
				{ id: 'section:applications', slug: 'applications', name: 'Applications', categories: [ideas, general] },
				{ id: 'section:developers', slug: 'developers', name: 'Developers', categories: [questions] }
			],
			ungrouped: [other]
		});
	});

	it('keeps slugs unchanged when a section with the same normalized name is filtered out', () => {
		const sections = [
			{ name: 'Marine Tech', categorySlugs: ['removed'] },
			{ name: 'MARINE—TECH!', categorySlugs: ['first'] },
			{ name: 'marine / tech', categorySlugs: ['second'] },
			{ name: 'Marine Tech 2', categorySlugs: ['third'] }
		];
		const available = [category('third'), category('second'), category('first')];
		const filtered = groupCategories(available, sections).groups;
		expect(filtered.map(({ id, slug }) => ({ id, slug }))).toEqual([
			{ id: 'section:marine-tech-3', slug: 'marine-tech-3' },
			{ id: 'section:marine-tech-4', slug: 'marine-tech-4' },
			{ id: 'section:marine-tech-2', slug: 'marine-tech-2' }
		]);
		expect(groupCategories([category('removed'), ...available], sections).groups.slice(1)).toEqual(filtered);
	});

	it('normalizes Unicode names and assigns a readable fallback for names with no letters or numbers', () => {
		const sections = [
			{ name: 'Capteurs – MÉTÉO ²', categorySlugs: ['weather'] },
			{ name: '⚓️ / !!!', categorySlugs: ['anchors'] },
			{ name: 'मौसम 航海', categorySlugs: ['navigation'] },
			{ name: '…', categorySlugs: ['other'] }
		];
		const available = [category('weather'), category('anchors'), category('navigation'), category('other')];
		expect(groupCategories(available, sections).groups.map(({ slug }) => slug)).toEqual([
			'capteurs-météo-2', 'section', 'मौसम-航海', 'section-2'
		]);
	});

	it('leaves topics ungrouped when the repository has no sections', () => {
		const categories = [category('ideas'), category('general')];
		expect(groupCategories(categories, [])).toEqual({ groups: [], ungrouped: categories });
	});

	it('keeps draft section IDs stable when the source changes their order', () => {
		const categories = [category('guides'), category('support')];
		const sections = [{ name: 'Learn', categorySlugs: ['guides'] }, { name: 'Other', categorySlugs: ['support'] }];
		expect(groupCategories(categories, sections).groups.map(({ id }) => id)).toEqual(['section:learn', 'section:other']);
		expect(groupCategories(categories, [...sections].reverse()).groups.map(({ id }) => id)).toEqual(['section:other', 'section:learn']);
	});
});

it('orders current topics by the board, ignores removed or repeated slugs, and appends new topics', () => {
	const categories = [category('general'), category('ideas'), category('new-topic')];
	expect(orderCategories(categories, ['ideas', 'deleted', 'general', 'ideas'])).toEqual([
		categories[1], categories[0], categories[2]
	]);
	expect(orderCategories(categories, [])).toEqual(categories);
});
