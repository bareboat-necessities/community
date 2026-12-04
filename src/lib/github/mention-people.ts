import type { Actor, Discussion } from './types';

export function discussionParticipants(discussion: Pick<Discussion, 'author' | 'comments'>, additional: readonly Actor[] = []): Actor[] {
	const people = new Map<string, Actor>();
	function add(author: Actor | null) {
		if (!author) return;
		const login = author.login.toLowerCase();
		if (!people.has(login)) people.set(login, author);
	}

	add(discussion.author);
	for (const comment of discussion.comments.nodes) {
		if (!comment.isMinimized && !comment.deletedAt) add(comment.author);
		for (const reply of comment.replies.nodes) {
			if (!reply.isMinimized && !reply.deletedAt) add(reply.author);
		}
	}
	for (const author of additional) add(author);
	return [...people.values()];
}
