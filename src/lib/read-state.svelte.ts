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

interface BulkCoverage {
	through: number | null;
	ahead: Record<string, number>;
}

interface BulkOperation {
	sequence: number;
	id: string;
	coverage: BulkCoverage;
	previous: BulkCoverage | null;
}

const { owner, name } = forumConfig.repo;
const repositoryPrefix = `dk:read:v1:${owner.toLowerCase()}/${name.toLowerCase()}:`;
const bulkPrefix = `${repositoryPrefix}bulk-operation:v1:`;
const unseen = Number.NEGATIVE_INFINITY;
const emptyCoverage: BulkCoverage = { through: null, ahead: {} };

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

function storeValue(key: string, value: string): void {
	try {
		localStorage.setItem(key, value);
	} catch {
		// The active tab keeps its read markers if storage is blocked or full.
	}
}

function validCoverage(value: BulkCoverage): boolean {
	return !!value && (value.through === null || Number.isSafeInteger(value.through)) &&
		!!value.ahead && typeof value.ahead === 'object' && !Array.isArray(value.ahead) &&
		Object.values(value.ahead).every(Number.isSafeInteger);
}

function parseBulk(value: string | null): BulkOperation | null {
	try {
		const operation = JSON.parse(value ?? 'null') as BulkOperation | null;
		if (operation && Number.isSafeInteger(operation.sequence) && operation.sequence > 0 &&
			typeof operation.id === 'string' && validCoverage(operation.coverage) &&
			(operation.previous === null || validCoverage(operation.previous))) return operation;
	} catch {
		// Ignore a corrupt storage entry.
	}
	return null;
}

function loadBulk(key: string): BulkOperation | null {
	try {
		return parseBulk(localStorage.getItem(key));
	} catch {
		return null;
	}
}

/** Order the operation, not its cutoff. An undo is a newer operation with an older cutoff. */
function newestBulk(first: BulkOperation | null, second: BulkOperation | null): BulkOperation | null {
	if (!first) return second;
	if (!second) return first;
	if (first.sequence !== second.sequence) return first.sequence > second.sequence ? first : second;
	// If two tabs race at the same sequence, a new reset takes precedence over undoing the old one.
	if (!!first.previous !== !!second.previous) return first.previous ? first : second;
	return first.id > second.id ? first : second;
}

function bulkOperationId(): string {
	return crypto.getRandomValues(new Uint32Array(4)).join('-');
}

function isLocalStorageEvent(event: StorageEvent): boolean {
	try {
		return event.storageArea === localStorage;
	} catch {
		return false;
	}
}

class ReadState {
	private scope = $state<{ discussions: string; legacyBulkRead: string; bulkOperation: string } | null>(null);
	private readonly revisions = new SvelteMap<string, number>();
	private readonly bulkOperations = new SvelteMap<string, BulkOperation>();

	setAccount(login: string | null): void {
		const account = login === null ? 'guest' : `account:${encodeURIComponent(login.toLowerCase())}`;
		this.scope = {
			discussions: `${repositoryPrefix}${account}:`,
			legacyBulkRead: `${repositoryPrefix}bulk-read:${account}`,
			bulkOperation: `${bulkPrefix}${account}`
		};
		this.refreshBulk(this.scope.bulkOperation);
	}

	private latestRevision(key: string): number {
		return Math.max(this.revisions.get(key) ?? unseen, loadRevision(key));
	}

	isUnread(discussion: DiscussionRevision): boolean {
		return this.isRevisionUnread(discussion.id, revisionOf(discussion));
	}

	isRevisionUnread(discussionId: string, revision: number): boolean {
		if (this.scope === null) return false;
		const coverage = this.bulkOperations.get(this.scope.bulkOperation)?.coverage ?? emptyCoverage;
		const ahead = Object.hasOwn(coverage.ahead, discussionId) ? coverage.ahead[discussionId] : unseen;
		return revision > Math.max(coverage.through ?? unseen, ahead, this.latestRevision(this.scope.legacyBulkRead),
			this.latestRevision(this.scope.discussions + discussionId));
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
		const key = this.scope.bulkOperation;
		const latest = this.refreshBulk(key);
		const previous = latest?.coverage ?? emptyCoverage;
		// Discussions and replies still loading are read through the click time.
		const through = Math.max(Date.now(), previous.through ?? unseen, this.latestRevision(this.scope.legacyBulkRead));
		const ahead = new Map(Object.entries(previous.ahead).filter(([, revision]) => revision > through));
		for (const discussion of discussions) {
			// Keep any already-visible revisions ahead of this device's clock local to that discussion.
			for (const revision of [revisionOf(discussion), discussion.replyAt ?? unseen]) {
				if (Number.isSafeInteger(revision) && revision > through) {
					ahead.set(discussion.id, Math.max(ahead.get(discussion.id) ?? unseen, revision));
				}
			}
		}
		this.saveBulk(key, {
			sequence: (latest?.sequence ?? 0) + 1,
			id: bulkOperationId(),
			coverage: { through, ahead: Object.fromEntries(ahead) },
			previous
		});
	}

	get bulkUndoId(): string | null {
		if (this.scope === null) return null;
		const key = this.scope.bulkOperation;
		const operation = this.bulkOperations.get(key);
		return operation?.previous ? `${key}:${operation.id}` : null;
	}

	undoMarkAllRead(expectedId: string): boolean {
		if (this.scope === null) return false;
		const key = this.scope.bulkOperation;
		const latest = this.refreshBulk(key);
		if (!latest?.previous || expectedId !== `${key}:${latest.id}`) return false;
		this.saveBulk(key, {
			sequence: latest.sequence + 1,
			id: bulkOperationId(),
			coverage: latest.previous,
			previous: null
		});
		return true;
	}

	private refreshBulk(key: string): BulkOperation | null {
		const latest = newestBulk(this.bulkOperations.get(key) ?? null, loadBulk(key));
		if (latest) this.bulkOperations.set(key, latest);
		return latest;
	}

	private saveBulk(key: string, operation: BulkOperation): void {
		this.bulkOperations.set(key, operation);
		storeValue(key, JSON.stringify(operation));
	}

	private syncBulk(key: string, event: StorageEvent): void {
		const received = parseBulk(event.newValue);
		const stored = loadBulk(key);
		if (!received && !stored) {
			this.bulkOperations.delete(key);
			return;
		}
		const latest = newestBulk(newestBulk(this.bulkOperations.get(key) ?? null, parseBulk(event.oldValue)),
			newestBulk(received, stored))!;
		this.bulkOperations.set(key, latest);
		if (latest.sequence !== stored?.sequence || latest.id !== stored.id) storeValue(key, JSON.stringify(latest));
	}

	private advanceRevision(key: string, revision: number): void {
		if (!Number.isFinite(revision)) return;
		if (revision <= this.latestRevision(key)) return;
		this.revisions.set(key, revision);
		storeValue(key, String(revision));
	}

	syncStorage(event: StorageEvent): void {
		if (!isLocalStorageEvent(event)) return;
		const { key, newValue } = event;
		if (key === null) {
			this.revisions.clear();
			this.bulkOperations.clear();
			return;
		}
		if (!key.startsWith(repositoryPrefix)) return;
		if (key.startsWith(bulkPrefix)) {
			this.syncBulk(key, event);
			return;
		}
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
		if (stored < latest) storeValue(key, String(latest));
	}
}

export const readState = new ReadState();
