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
				{ id: '1', name: 'Applications', categories: [ideas, general] },
				{ id: '2', name: 'Developers', categories: [questions] }
			],
			ungrouped: [other]
		});
	});

	it('leaves topics ungrouped when the repository has no sections', () => {
		const categories = [category('ideas'), category('general')];
		expect(groupCategories(categories, [])).toEqual({ groups: [], ungrouped: categories });
	});
});
