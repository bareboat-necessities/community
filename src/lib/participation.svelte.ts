import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { getDiscussionActivity } from './github/api';
import { collectDiscussionActivity, mergeReplyActivity, noReplyActivity, type ReplyActivity } from './github/reply-activity';
import type { Actor, Discussion } from './github/types';

type LoadStatus = 'idle' | 'loading' | 'ready' | 'error';
type PostIdentity = Pick<Discussion, 'number'> & { author: Pick<Actor, 'login'> | null };

class Participation {
	private account = $state<string | null>(null);
	private loadStatus = $state<LoadStatus>('idle');
	private numbers = new SvelteSet<number>();
	private mentions = new SvelteSet<number>();
	private replies = new SvelteMap<number, ReplyActivity>();
	private observed = new SvelteMap<number, ReplyActivity>();
	private checkedAt = 0;
	private request = 0;
	private pending: Promise<void> | null = null;

	get login() {
		return this.account;
	}

	get status() {
		return this.loadStatus;
	}

	async setAccount(login: string | null): Promise<void> {
		const account = login?.toLowerCase() || null;
		if (account === this.account && this.loadStatus !== 'error') {
			await this.pending;
			return;
		}
		if (account !== this.account) {
			this.account = account;
			this.numbers.clear();
			this.mentions.clear();
			this.replies.clear();
			this.observed.clear();
			this.checkedAt = 0;
		}
		const request = ++this.request;
		if (!account) {
			this.pending = null;
			this.loadStatus = 'idle';
			return;
		}

		this.loadStatus = 'loading';
		this.pending = this.load(account, request);
		await this.pending;
	}

	refresh() {
		if (!this.account || this.pending || Date.now() - this.checkedAt < 60_000) return;
		this.loadStatus = 'loading';
		this.pending = this.load(this.account, ++this.request);
	}

	private async load(account: string, request: number) {
		this.checkedAt = Date.now();
		try {
			const fetched = await getDiscussionActivity(account, (number, activity) => {
				if (request !== this.request) return;
				if (activity.participated) this.numbers.add(number);
				if (activity.mentioned) this.mentions.add(number);
				if (Number.isFinite(activity.incoming)) this.replies.set(number, activity);
				else this.replies.delete(number);
			});
			if (request !== this.request) return;
			for (const number of fetched.participated) this.numbers.add(number);
			for (const number of fetched.mentioned) this.mentions.add(number);
			this.replies.clear();
			for (const [number, activity] of fetched.replies) this.replies.set(number, activity);
			this.loadStatus = 'ready';
		} catch {
			if (request === this.request) this.loadStatus = 'error';
		} finally {
			if (request === this.request) this.pending = null;
		}
	}

	private owns(author: Pick<Actor, 'login'> | null) {
		return Boolean(this.account && author?.login.toLowerCase() === this.account);
	}

	isParticipating(post: PostIdentity) {
		return this.numbers.has(post.number) || this.owns(post.author);
	}

	isMentioned(post: Pick<PostIdentity, 'number'>) {
		return this.mentions.has(post.number);
	}

	/** The latest incoming message that remains unanswered in this discussion. */
	replyNeededAt(number: number): number | null {
		if (!this.account) return null;
		const local = this.observed.get(number) ?? noReplyActivity;
		const remote = this.replies.get(number) ?? noReplyActivity;
		const activity = mergeReplyActivity(local, remote);
		return activity.incoming > activity.replied ? activity.incoming : null;
	}

	/** Record a mutation only for the account that initiated it. */
	remember(number: number, login = this.account) {
		if (this.account && login?.toLowerCase() === this.account) this.numbers.add(number);
	}

	rememberReply(number: number, createdAt: string, login: string | null | undefined) {
		if (!this.account || login?.toLowerCase() !== this.account) return;
		this.remember(number, login);
		const replied = Date.parse(createdAt);
		if (!Number.isFinite(replied)) return;
		const previous = this.observed.get(number) ?? noReplyActivity;
		this.observed.set(number, mergeReplyActivity(previous, { incoming: -Infinity, replied }));
	}

	rememberDiscussion(discussion: Pick<Discussion, 'number' | 'author' | 'bodyHTML' | 'createdAt' | 'lastEditedAt' | 'comments'>) {
		if (!this.account) return;
		const activity = collectDiscussionActivity(discussion, this.account);
		const previous = this.observed.get(discussion.number) ?? noReplyActivity;
		this.observed.set(discussion.number, mergeReplyActivity(previous, activity));
		if (activity.participated) this.remember(discussion.number);
		if (activity.mentioned) this.mentions.add(discussion.number);
		return activity.incoming;
	}
}

export const participation = new Participation();
