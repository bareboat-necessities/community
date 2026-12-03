import type { DiscussionSection } from './config/schema';
import type { Category } from './github/types';

export function groupCategories(categories: Category[], sections: DiscussionSection[]) {
	const remaining = new Map(categories.map((category) => [category.slug, category]));
	const groups: { id: string; name: string; categories: Category[] }[] = [];
	for (const [index, section] of sections.entries()) {
		const members: Category[] = [];
		for (const slug of section.categorySlugs) {
			const category = remaining.get(slug);
			if (!category) continue;
			members.push(category);
			remaining.delete(slug);
		}
		if (members.length) groups.push({ id: String(index), name: section.name, categories: members });
	}
	return { groups, ungrouped: [...remaining.values()] };
}
