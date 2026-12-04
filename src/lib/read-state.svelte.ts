import { SvelteMap } from 'svelte/reactivity';
import { forumConfig } from '$lib/config';

interface DiscussionRevision {
	id: string;
	createdAt: string;
	updatedAt?: string;
}

interface BulkDiscussionRevision extends DiscussionRevision {
	replyAt?: number | null;
}

const { owner, name } = forumConfig.repo;
const repositoryPrefix = `dk:read:v1:${owner.toLowerCase()}/${name.toLowerCase()}:`;
const unseen = Number.NEGATIVE_INFINITY;

function revisionOf(discussion: DiscussionRevision): number {
	return Date.parse(discussion.updatedAt ?? discussion.createdAt);
}

function parseStored(value: string | null): number {
	const revision = value?.trim() ? Number(value) : unseen;
	return Number.isSafeInteger(revision) ? revision : unseen;
}

function loadRevision(key: string): number {
	try {
		return parseStored(localStorage.getItem(key));
	} catch {
		return unseen;
	}
}

function storeRevision(key: string, revision: number): void {
	try {
		localStorage.setItem(key, String(revision));
	} catch {
		// The active tab keeps its read markers if storage is blocked or full.
	}
}

function isLocalStorageEvent(event: StorageEvent): boolean {
	try {
		return event.storageArea === localStorage;
	} catch {
		return false;
	}
}

class ReadState {
	private scope = $state<{ discussions: string; bulkRead: string } | null>(null);
	private readonly revisions = new SvelteMap<string, number>();

	setAccount(login: string | null): void {
		const account = login === null ? 'guest' : `account:${encodeURIComponent(login.toLowerCase())}`;
		this.scope = {
			discussions: `${repositoryPrefix}${account}:`,
			bulkRead: `${repositoryPrefix}bulk-read:${account}`
		};
	}

	private latestRevision(key: string): number {
		return Math.max(this.revisions.get(key) ?? unseen, loadRevision(key));
	}

	isUnread(discussion: DiscussionRevision): boolean {
		return this.isRevisionUnread(discussion.id, revisionOf(discussion));
	}

	isRevisionUnread(discussionId: string, revision: number): boolean {
		return this.scope !== null &&
			revision > this.latestRevision(this.scope.bulkRead) &&
			revision > this.latestRevision(this.scope.discussions + discussionId);
	}

	markRead(discussion: DiscussionRevision): void {
		this.markRevisionRead(discussion.id, revisionOf(discussion));
	}

	markRevisionRead(discussionId: string, revision: number): void {
		if (this.scope === null) return;
		this.advanceRevision(this.scope.discussions + discussionId, revision);
	}

	markAllRead(discussions: readonly BulkDiscussionRevision[]): void {
		if (this.scope === null) return;
		const key = this.scope.bulkRead;
		// Discussions and replies still loading are read through the click time.
		this.advanceRevision(key, Date.now());
		const cutoff = this.latestRevision(key);
		for (const discussion of discussions) {
			// Keep any already-visible revisions ahead of this device's clock local to that discussion.
			const updatedAt = revisionOf(discussion);
			const replyAt = discussion.replyAt ?? unseen;
			if (updatedAt > cutoff) this.markRevisionRead(discussion.id, updatedAt);
			if (replyAt > cutoff) this.markRevisionRead(discussion.id, replyAt);
		}
	}

	private advanceRevision(key: string, revision: number): void {
		if (!Number.isFinite(revision)) return;
		if (revision <= this.latestRevision(key)) return;
		this.revisions.set(key, revision);
		storeRevision(key, revision);
	}

	syncStorage(event: StorageEvent): void {
		if (!isLocalStorageEvent(event)) return;
		const { key, newValue } = event;
		if (key === null) {
			this.revisions.clear();
			return;
		}
		if (!key.startsWith(repositoryPrefix)) return;
		const revision = parseStored(newValue);
		if (revision === unseen) {
			this.revisions.delete(key);
			return;
		}
		const stored = loadRevision(key);
		const latest = Math.max(this.revisions.get(key) ?? unseen, parseStored(event.oldValue), revision, stored);
		this.revisions.set(key, latest);
		// Two tabs can read the same old value and then race to write. Repair
		// a stale last write, keeping the largest revision seen in either tab.
		if (stored < latest) storeRevision(key, latest);
	}
}

export const readState = new ReadState();
