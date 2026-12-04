import { forumConfig } from '$lib/config';
import type { Comment, Discussion } from '$lib/github/types';

const remembered = new Set<string>();

function storageKey(kind: 'discussion' | 'comment', id: number | string): string {
	const { owner, name } = forumConfig.repo;
	return `dk:deleted:v1:${owner.toLowerCase()}/${name.toLowerCase()}:${kind}:${encodeURIComponent(id)}`;
}

function remember(key: string): void {
	remembered.add(key);
	try {
		localStorage.setItem(key, '1');
	} catch {
		// Deletions still take effect in this tab when storage is unavailable.
	}
}

function isRemembered(key: string): boolean {
	if (remembered.has(key)) return true;
	try {
		return localStorage.getItem(key) === '1';
	} catch {
		return false;
	}
}

export function rememberDeletedDiscussion(number: number): void {
	remember(storageKey('discussion', number));
}

export function isDeletedDiscussion(number: number): boolean {
	return isRemembered(storageKey('discussion', number));
}

export function rememberDeletedComment(id: string): void {
	remember(storageKey('comment', id));
}

export function isDeletedComment(id: string): boolean {
	return isRemembered(storageKey('comment', id));
}

export function applyDiscussionDeletions(discussion: Discussion): Discussion {
	const { comments } = discussion;
	const nodes: Comment[] = [];
	for (const comment of comments.nodes) {
		const replyNodes = comment.replies.nodes.filter((reply) => !(reply.isMinimized || reply.deletedAt || isDeletedComment(reply.id)));
		const removedReplies = comment.replies.nodes.length - replyNodes.length;
		const replies = removedReplies ? {
			...comment.replies,
			nodes: replyNodes,
			totalCount: Math.max(replyNodes.length, comment.replies.totalCount - removedReplies)
		} : comment.replies;
		const deleted = Boolean(comment.deletedAt || isDeletedComment(comment.id));
		if (!deleted && !comment.isMinimized) {
			nodes.push(removedReplies ? { ...comment, replies } : comment);
			continue;
		}
		if (deleted && !replies.totalCount && !replies.nodes.length && !replies.pageInfo?.hasNextPage) continue;
		// Retain visible replies without copying the moderated parent's content or author.
		nodes.push({
			id: comment.id,
			createdAt: comment.createdAt,
			author: null,
			bodyHTML: deleted ? '<p>Comment deleted.</p>' : '<p>GitHub minimized this comment.</p>',
			reactionGroups: [],
			isAnswer: false,
			viewerCanDelete: false,
			...(comment.deletedAt ? { deletedAt: comment.deletedAt } : {}),
			...(!deleted ? { isMinimized: true } : {}),
			replies
		});
	}
	const removedComments = comments.nodes.length - nodes.length;
	if (!removedComments && nodes.every((node, index) => node === comments.nodes[index])) return discussion;
	return {
		...discussion,
		comments: {
			...comments,
			nodes,
			totalCount: Math.max(nodes.length, comments.totalCount - removedComments)
		}
	};
}
