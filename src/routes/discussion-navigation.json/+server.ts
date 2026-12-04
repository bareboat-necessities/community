import { resolve } from 'node:path';
import { json } from '@sveltejs/kit';
import { forumConfig } from '$lib/config';
import { loadDiscussionNavigation } from '../../../templates/archive/.github/scripts/discussion-navigation.mjs';

export const prerender = true;

export async function GET() {
	const { owner, name, discussionBoardUrl } = forumConfig.repo;
	const navigation = await loadDiscussionNavigation({
		repository: `${owner}/${name}`,
		discussionBoardUrl,
		parserPath: resolve('templates/archive/.github/scripts/parse-discussion-navigation.py')
	});
	return json(navigation);
}
