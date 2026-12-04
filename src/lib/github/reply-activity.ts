import { mentionsUser } from './mentions';

type Message = {
	author: { login: string } | null;
	bodyHTML: string;
	createdAt: string;
	lastEditedAt?: string | null;
	deletedAt?: string | null;
	isMinimized?: boolean;
};
type Comment = Message & { replies: { nodes: Message[] } };
export type ReplyActivityDiscussion = Message & { comments: { nodes: Comment[] } };

export type ReplyActivity = {
	/** Most recent post or reply asking for the current user's attention. */
	incoming: number;
	/** Most recent comment or reply sent by the current user. */
	replied: number;
};

export type DiscussionActivity = ReplyActivity & { participated: boolean; mentioned: boolean };

export const noReplyActivity: ReplyActivity = { incoming: -Infinity, replied: -Infinity };

function timestamp(value: string | null | undefined) {
	const date = value ? Date.parse(value) : NaN;
	return Number.isFinite(date) ? date : -Infinity;
}

export function mergeReplyActivity(first: ReplyActivity, second: ReplyActivity): ReplyActivity {
	return { incoming: Math.max(first.incoming, second.incoming), replied: Math.max(first.replied, second.replied) };
}

export function collectDiscussionActivity(discussion: ReplyActivityDiscussion, account: string): DiscussionActivity {
	const owns = (message: Message) => message.author?.login.toLowerCase() === account;
	const activity = { ...noReplyActivity, participated: false, mentioned: false };

	function observe(message: Message, addressedToUser: boolean, root = false) {
		if (message.deletedAt) return;
		if (owns(message)) {
			activity.participated = true;
			if (!root) activity.replied = Math.max(activity.replied, timestamp(message.createdAt));
			return;
		}
		if (message.isMinimized) return;
		const mentioned = mentionsUser(message.bodyHTML, account);
		activity.mentioned ||= mentioned;
		if (addressedToUser || mentioned) {
			const revision = Math.max(timestamp(message.createdAt), mentioned ? timestamp(message.lastEditedAt) : -Infinity);
			activity.incoming = Math.max(activity.incoming, revision);
		}
	}

	observe(discussion, false, true);
	const ownDiscussion = owns(discussion);
	for (const comment of discussion.comments.nodes) {
		observe(comment, ownDiscussion);
		const ownComment = !comment.isMinimized && !comment.deletedAt && owns(comment);
		// GitHub keeps every nested reply in one flat branch. A visible reply
		// from the viewer starts their participation in that branch.
		let joinedAt = Infinity;
		for (const reply of comment.replies.nodes) {
			if (reply.isMinimized || reply.deletedAt || !owns(reply)) continue;
			const createdAt = timestamp(reply.createdAt);
			if (Number.isFinite(createdAt)) joinedAt = Math.min(joinedAt, createdAt);
		}
		for (const reply of comment.replies.nodes) {
			observe(reply, ownDiscussion || ownComment || timestamp(reply.createdAt) > joinedAt);
		}
	}
	return activity;
}
