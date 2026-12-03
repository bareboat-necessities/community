import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockConfig } = vi.hoisted(() => ({ mockConfig: { repo: { owner: 'BBN', name: 'Forum' } } }));
vi.mock('$lib/config', () => ({ forumConfig: mockConfig }));

const first = { id: 'D_one', createdAt: '2026-12-01T10:15:00Z' };
const reply = { ...first, updatedAt: '2026-12-01T11:20:00Z' };
const second = { ...first, id: 'D_two' };
const guestKey = 'dk:read:v1:bbn/forum:guest:D_one';
let readState: typeof import('$lib/read-state.svelte').readState;

beforeEach(async () => {
	localStorage.clear();
	mockConfig.repo = { owner: 'BBN', name: 'Forum' };
	vi.resetModules();
	({ readState } = await import('$lib/read-state.svelte'));
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('readState', () => {
	it('waits for an account or the guest scope to be selected', () => {
		expect(readState.isUnread(first)).toBe(false);
		readState.markRead(first);
		expect(localStorage.length).toBe(0);
		readState.setAccount(null);
		expect(readState.isUnread(first)).toBe(true);
	});

	it('marks the exact viewed revision and leaves every other discussion unread', () => {
		readState.setAccount(null);
		readState.markRead(first);
		expect(readState.isUnread(first)).toBe(false);
		expect(readState.isUnread(second)).toBe(true);
		expect(readState.isUnread(reply)).toBe(true);
		readState.markRead(reply);
		expect(readState.isUnread(reply)).toBe(false);
		expect(localStorage.getItem(guestKey)).toBe(String(Date.parse(reply.updatedAt)));
	});

	it('never makes a newer read revision unread by displaying stale data', () => {
		readState.setAccount(null);
		readState.markRead(reply);
		const writes = vi.spyOn(Storage.prototype, 'setItem');
		readState.markRead(first);
		readState.markRead(reply);
		expect(writes).not.toHaveBeenCalled();
		expect(readState.isUnread(reply)).toBe(false);
	});

	it('keeps guest, account and repository read markers isolated', async () => {
		readState.setAccount(null);
		readState.markRead(first);
		readState.setAccount('Guest');
		expect(readState.isUnread(first)).toBe(true);
		readState.setAccount('Tess');
		readState.markRead(reply);
		readState.setAccount('Other');
		expect(readState.isUnread(reply)).toBe(true);
		readState.setAccount('tess');
		expect(readState.isUnread(reply)).toBe(false);
		readState.setAccount(null);
		expect(readState.isUnread(first)).toBe(false);
		expect(readState.isUnread(reply)).toBe(true);

		vi.resetModules();
		mockConfig.repo = { owner: 'BBN', name: 'Another' };
		const otherForum = (await import('$lib/read-state.svelte')).readState;
		otherForum.setAccount(null);
		expect(otherForum.isUnread(first)).toBe(true);
	});

	it('loads persisted reads after reopening the forum', async () => {
		readState.setAccount('Tess');
		readState.markRead(first);
		vi.resetModules();
		const nextVisit = (await import('$lib/read-state.svelte')).readState;
		nextVisit.setAccount('tess');
		expect(nextVisit.isUnread(first)).toBe(false);
		expect(nextVisit.isUnread(reply)).toBe(true);
	});

	it('ignores malformed discussion revisions and corrupt stored markers', () => {
		readState.setAccount(null);
		const invalid = { ...first, updatedAt: 'missing' };
		readState.markRead(invalid);
		expect(readState.isUnread(invalid)).toBe(false);
		expect(localStorage.getItem(guestKey)).toBeNull();
		localStorage.setItem(guestKey, 'yesterday');
		expect(readState.isUnread(first)).toBe(true);
	});

	it('tracks reads in memory when browser storage is unavailable', () => {
		vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
		readState.setAccount(null);
		expect(readState.isUnread(first)).toBe(true);
		readState.markRead(first);
		readState.setAccount('other');
		expect(readState.isUnread(first)).toBe(true);
		readState.setAccount(null);
		expect(readState.isUnread(first)).toBe(false);
	});

	it('synchronizes a newer marker and repairs a concurrent stale write', () => {
		readState.setAccount(null);
		const firstRevision = String(Date.parse(first.createdAt));
		const replyRevision = String(Date.parse(reply.updatedAt));
		localStorage.setItem(guestKey, replyRevision);
		readState.syncStorage(new StorageEvent('storage', { key: guestKey, newValue: replyRevision, storageArea: localStorage }));
		expect(readState.isUnread(reply)).toBe(false);

		localStorage.setItem(guestKey, firstRevision);
		readState.syncStorage(new StorageEvent('storage', { key: guestKey, newValue: firstRevision, storageArea: localStorage }));
		expect(localStorage.getItem(guestKey)).toBe(replyRevision);
		expect(readState.isUnread(reply)).toBe(false);
	});

	it('ignores unrelated keys and other storage areas', () => {
		readState.setAccount(null);
		const revision = String(Date.parse(first.createdAt));
		readState.syncStorage(new StorageEvent('storage', { key: guestKey, newValue: revision, storageArea: sessionStorage }));
		readState.syncStorage(new StorageEvent('storage', { key: 'other-key', newValue: revision, storageArea: localStorage }));
		expect(readState.isUnread(first)).toBe(true);
		expect(localStorage.length).toBe(0);
	});

	it('responds to storage removal and clear events', () => {
		readState.setAccount(null);
		readState.markRead(first);
		localStorage.removeItem(guestKey);
		readState.syncStorage(new StorageEvent('storage', { key: guestKey, storageArea: localStorage }));
		expect(readState.isUnread(first)).toBe(true);
		readState.markRead(first);
		localStorage.clear();
		readState.syncStorage(new StorageEvent('storage', { storageArea: localStorage }));
		expect(readState.isUnread(first)).toBe(true);
	});

	it('ignores sync events when the browser storage getter throws', () => {
		readState.setAccount(null);
		const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
		const event = new StorageEvent('storage', {
			key: guestKey, newValue: String(Date.parse(first.createdAt)), storageArea: localStorage
		});
		Object.defineProperty(globalThis, 'localStorage', {
			configurable: true,
			get() { throw new Error('blocked'); }
		});
		try {
			expect(() => readState.syncStorage(event)).not.toThrow();
			expect(readState.isUnread(first)).toBe(true);
		} finally {
			if (original) Object.defineProperty(globalThis, 'localStorage', original);
			else Reflect.deleteProperty(globalThis, 'localStorage');
		}
	});
});
