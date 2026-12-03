import { SvelteSet } from 'svelte/reactivity';
import { getDiscussionActivity } from './github/api';
import { mentionsUser } from './github/mentions';
import type { Actor, Discussion } from './github/types';

type LoadStatus = 'idle' | 'loading' | 'ready' | 'error';
type PostIdentity = Pick<Discussion, 'number'> & { author: Pick<Actor, 'login'> | null };

class Participation {
	private account = $state<string | null>(null);
	private loadStatus = $state<LoadStatus>('idle');
	private numbers = new SvelteSet<number>();
	private mentions = new SvelteSet<number>();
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

	private async load(account: string, request: number) {
		try {
			const fetched = await getDiscussionActivity(account);
			if (request !== this.request) return;
			for (const number of fetched.participated) this.numbers.add(number);
			for (const number of fetched.mentioned) this.mentions.add(number);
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

	/** Record a mutation only for the account that initiated it. */
	remember(number: number, login = this.account) {
		if (this.account && login?.toLowerCase() === this.account) this.numbers.add(number);
	}

	rememberDiscussion(discussion: PostIdentity & Pick<Discussion, 'bodyHTML' | 'comments'>) {
		if (
			this.owns(discussion.author) ||
			discussion.comments.nodes.some((comment) =>
				this.owns(comment.author) || comment.replies.nodes.some((reply) => this.owns(reply.author))
			)
		) {
			this.remember(discussion.number);
		}
		const account = this.account;
		if (!account || this.mentions.has(discussion.number)) return;
		const mentions = (post: Pick<PostIdentity, 'author'> & { bodyHTML: string; isMinimized?: boolean }) =>
			!post.isMinimized && !this.owns(post.author) && mentionsUser(post.bodyHTML, account);
		if (mentions(discussion) || discussion.comments.nodes.some((comment) =>
			mentions(comment) || comment.replies.nodes.some(mentions)
		)) {
			this.mentions.add(discussion.number);
		}
	}
}

export const participation = new Participation();
