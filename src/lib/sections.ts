import type { DiscussionSection } from './config/schema';
import type { Category } from './github/types';

export interface DiscussionNavigation {
	sections: DiscussionSection[];
	categorySlugs: string[];
}

/** Match GitHub's displayed order and keep any newer topics absent from the snapshot. */
export function orderCategories(categories: Category[], navigationSlugs: readonly string[]): Category[] {
	const remaining = new Map(categories.map((category) => [category.slug, category]));
	const ordered: Category[] = [];
	for (const slug of navigationSlugs) {
		const category = remaining.get(slug);
		if (!category) continue;
		ordered.push(category);
		remaining.delete(slug);
	}
	return [...ordered, ...remaining.values()];
}

function sectionSlug(name: string): string {
	const words = name.normalize('NFKC').toLowerCase().match(/(?:[\p{L}\p{N}]\p{M}*)+/gu);
	return words?.join('-') ?? 'section';
}

export function groupCategories(categories: Category[], sections: DiscussionSection[]) {
	const remaining = new Map(categories.map((category) => [category.slug, category]));
	const baseSlugs = sections.map((section) => sectionSlug(section.name));
	const reserved = new Set(baseSlugs);
	const assigned = new Set<string>();
	const groups: { id: string; slug: string; name: string; categories: Category[] }[] = [];
	for (const [index, section] of sections.entries()) {
		// Assign slugs even to sections hidden by the current category filter.
		const base = baseSlugs[index];
		let routeSlug = base;
		if (assigned.has(base)) {
			let suffix = 2;
			do {
				routeSlug = `${base}-${suffix++}`;
			} while (reserved.has(routeSlug));
			reserved.add(routeSlug);
		}
		assigned.add(base);
		const members: Category[] = [];
		for (const slug of section.categorySlugs) {
			const category = remaining.get(slug);
			if (!category) continue;
			members.push(category);
			remaining.delete(slug);
		}
		if (members.length) groups.push({ id: `section:${routeSlug}`, slug: routeSlug, name: section.name, categories: members });
	}
	return { groups, ungrouped: [...remaining.values()] };
}
