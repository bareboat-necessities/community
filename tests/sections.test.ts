import { describe, expect, it } from 'vitest';
import type { Category } from '../src/lib/github/types';
import { groupCategories } from '../src/lib/sections';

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
				{ id: '1', slug: 'applications', name: 'Applications', categories: [ideas, general] },
				{ id: '2', slug: 'developers', name: 'Developers', categories: [questions] }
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
			{ id: '1', slug: 'marine-tech-3' },
			{ id: '2', slug: 'marine-tech-4' },
			{ id: '3', slug: 'marine-tech-2' }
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
});
