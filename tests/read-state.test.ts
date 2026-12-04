import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockConfig } = vi.hoisted(() => ({ mockConfig: { repo: { owner: 'ExampleOrg', name: 'Forum' } } }));
vi.mock('$lib/config', () => ({ forumConfig: mockConfig }));

const first = { id: 'D_one', createdAt: '2026-12-01T10:15:00Z' };
const reply = { ...first, updatedAt: '2026-12-01T11:20:00Z' };
const second = { ...first, id: 'D_two' };
const guestKey = 'dk:read:v1:exampleorg/forum:guest:D_one';
const guestBulkKey = 'dk:read:v1:exampleorg/forum:bulk-read:guest';
const guestOperationKey = 'dk:read:v1:exampleorg/forum:bulk-operation:v1:guest';
const noon = Date.parse('2026-12-01T12:00:00Z');
const emptyCoverage = { through: null, ahead: {} };
let readState: typeof import('$lib/read-state.svelte').readState;

function storeGuestOperation(value: string | null, oldValue: string | null = null) {
	if (value === null) localStorage.removeItem(guestOperationKey);
	else localStorage.setItem(guestOperationKey, value);
	readState.syncStorage(new StorageEvent('storage', { key: guestOperationKey, oldValue, newValue: value, storageArea: localStorage }));
}

beforeEach(async () => {
	localStorage.clear();
	mockConfig.repo = { owner: 'ExampleOrg', name: 'Forum' };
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
		readState.markAllRead([first]);
		expect(readState.bulkUndoId).toBeNull();
		expect(readState.undoMarkAllRead('unavailable')).toBe(false);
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
		mockConfig.repo = { owner: 'ExampleOrg', name: 'Another' };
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

	it('marks discussions and late-loading reply activity through the bulk action time', () => {
		vi.spyOn(Date, 'now').mockReturnValue(noon);
		readState.setAccount(null);
		readState.markAllRead([first]);

		expect(readState.isUnread(first)).toBe(false);
		expect(readState.isUnread(second)).toBe(false);
		expect(readState.isRevisionUnread(second.id, noon)).toBe(false);
		expect(readState.isRevisionUnread(second.id, noon + 1)).toBe(true);
		expect(readState.isUnread({ ...first, updatedAt: new Date(noon + 1).toISOString() })).toBe(true);
		expect(JSON.parse(localStorage.getItem(guestOperationKey)!)).toMatchObject({ coverage: { through: noon, ahead: {} } });
		expect(localStorage.getItem(guestBulkKey)).toBeNull();
		expect(localStorage.getItem(guestKey)).toBeNull();
	});

	it('preserves known revisions ahead of the clock without catching up later activity on other discussions', () => {
		vi.spyOn(Date, 'now').mockReturnValue(noon);
		readState.setAccount(null);
		const ahead = { ...first, updatedAt: new Date(noon + 2_000).toISOString() };
		readState.markAllRead([{ ...ahead, replyAt: noon + 4_000 }, { ...second, replyAt: null }]);

		expect(readState.isUnread(ahead)).toBe(false);
		expect(readState.isRevisionUnread(first.id, noon + 4_000)).toBe(false);
		expect(readState.isRevisionUnread(first.id, noon + 4_001)).toBe(true);
		expect(readState.isRevisionUnread(second.id, noon + 1)).toBe(true);
		expect(JSON.parse(localStorage.getItem(guestOperationKey)!)).toMatchObject({
			coverage: { through: noon, ahead: { [first.id]: noon + 4_000 } }
		});
		expect(localStorage.getItem(guestKey)).toBeNull();
	});

	it('reloads the bulk cutoff only for the account and repository that marked it', async () => {
		vi.spyOn(Date, 'now').mockReturnValue(noon);
		readState.setAccount('TESS');
		readState.markAllRead([]);
		const undoId = readState.bulkUndoId!;
		vi.resetModules();
		const nextVisit = (await import('$lib/read-state.svelte')).readState;
		nextVisit.setAccount('tess');
		expect(nextVisit.isUnread(first)).toBe(false);
		expect(nextVisit.bulkUndoId).toBe(undoId);
		nextVisit.setAccount(null);
		expect(nextVisit.isUnread(first)).toBe(true);
		expect(nextVisit.undoMarkAllRead(undoId)).toBe(false);
		nextVisit.setAccount('other');
		expect(nextVisit.isUnread(first)).toBe(true);
		expect(nextVisit.undoMarkAllRead(undoId)).toBe(false);
		nextVisit.setAccount('tess');
		expect(nextVisit.undoMarkAllRead(undoId)).toBe(true);
		expect(nextVisit.isUnread(first)).toBe(true);

		vi.resetModules();
		mockConfig.repo = { owner: 'ExampleOrg', name: 'Another' };
		const otherForum = (await import('$lib/read-state.svelte')).readState;
		otherForum.setAccount('tess');
		expect(otherForum.isUnread(first)).toBe(true);
		expect(otherForum.bulkUndoId).toBeNull();
	});

	it('synchronizes the bulk cutoff and repairs an older write from another tab', () => {
		vi.spyOn(Date, 'now').mockReturnValue(noon - 1_000);
		readState.setAccount(null);
		localStorage.setItem(guestBulkKey, String(noon));
		readState.syncStorage(new StorageEvent('storage', { key: guestBulkKey, newValue: String(noon), storageArea: localStorage }));
		readState.markAllRead([]);
		expect(localStorage.getItem(guestBulkKey)).toBe(String(noon));

		const stale = String(noon - 1_000);
		localStorage.setItem(guestBulkKey, stale);
		readState.syncStorage(new StorageEvent('storage', { key: guestBulkKey, newValue: stale, storageArea: localStorage }));
		expect(localStorage.getItem(guestBulkKey)).toBe(String(noon));
		expect(readState.isRevisionUnread(first.id, noon)).toBe(false);
		expect(readState.isRevisionUnread(first.id, noon + 1)).toBe(true);
	});

	it('tracks the bulk cutoff in the active tab when storage is blocked', () => {
		vi.spyOn(Date, 'now').mockReturnValue(noon);
		vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
		readState.setAccount(null);
		readState.markAllRead([]);
		expect(readState.isUnread(second)).toBe(false);
		expect(readState.isRevisionUnread(second.id, noon + 1)).toBe(true);
		expect(readState.undoMarkAllRead(readState.bulkUndoId!)).toBe(true);
		expect(readState.isUnread(second)).toBe(true);
	});

	it('undoes only the bulk reset while keeping reads made before and after it', () => {
		vi.spyOn(Date, 'now').mockReturnValue(noon);
		const third = { ...first, id: 'D_three' };
		readState.setAccount(null);
		readState.markRead(first);
		readState.markAllRead([{ ...third, updatedAt: 'invalid', replyAt: noon + 1_000 }]);
		const undoId = readState.bulkUndoId!;
		readState.markRead(second);

		expect(readState.isRevisionUnread(third.id, noon + 1_000)).toBe(false);
		expect(readState.isRevisionUnread(third.id, noon + 1_001)).toBe(true);
		expect(readState.undoMarkAllRead(undoId)).toBe(true);
		expect(readState.bulkUndoId).toBeNull();
		expect(readState.isUnread(first)).toBe(false);
		expect(readState.isUnread(second)).toBe(false);
		expect(readState.isUnread(reply)).toBe(true);
		expect(readState.isRevisionUnread(third.id, Date.parse(third.createdAt))).toBe(true);
		expect(readState.isRevisionUnread(third.id, noon + 1_000)).toBe(true);
		expect(readState.undoMarkAllRead(undoId)).toBe(false);
	});

	it('restores the previous coverage and does not undo a legacy reset', () => {
		const clock = vi.spyOn(Date, 'now').mockReturnValue(noon);
		localStorage.setItem(guestBulkKey, String(noon - 1_000));
		readState.setAccount(null);
		expect(readState.bulkUndoId).toBeNull();
		readState.markAllRead([{ ...first, replyAt: noon + 3_000 }, { ...second, replyAt: noon + 1_000 }]);
		const firstId = readState.bulkUndoId!;
		clock.mockReturnValue(noon + 2_000);
		readState.markAllRead([]);
		const secondId = readState.bulkUndoId!;
		expect(secondId).not.toBe(firstId);
		expect(JSON.parse(localStorage.getItem(guestOperationKey)!).coverage.ahead).toEqual({ [first.id]: noon + 3_000 });
		expect(readState.undoMarkAllRead(firstId)).toBe(false);
		expect(readState.undoMarkAllRead(secondId)).toBe(true);
		expect(readState.isRevisionUnread(first.id, noon + 3_000)).toBe(false);
		expect(readState.isRevisionUnread(second.id, noon + 1_000)).toBe(false);
		expect(readState.isRevisionUnread(second.id, noon + 2_000)).toBe(true);

		storeGuestOperation(null);
		expect(readState.isRevisionUnread(first.id, noon - 1_000)).toBe(false);
		expect(readState.isRevisionUnread(first.id, noon)).toBe(true);
	});

	it('keeps the previous legacy cutoff after undoing the first new reset', () => {
		vi.spyOn(Date, 'now').mockReturnValue(noon);
		localStorage.setItem(guestBulkKey, String(noon - 1_000));
		readState.setAccount(null);
		readState.markAllRead([]);
		expect(readState.isRevisionUnread(first.id, noon)).toBe(false);
		expect(readState.undoMarkAllRead(readState.bulkUndoId!)).toBe(true);
		expect(readState.isRevisionUnread(first.id, noon - 1_000)).toBe(false);
		expect(readState.isRevisionUnread(first.id, noon)).toBe(true);
	});

	it('rejects a stale undo even before the newer cross-tab reset event arrives', () => {
		vi.spyOn(Date, 'now').mockReturnValue(noon);
		readState.setAccount(null);
		readState.markAllRead([]);
		const oldId = readState.bulkUndoId!;
		const original = JSON.parse(localStorage.getItem(guestOperationKey)!);
		localStorage.setItem(guestOperationKey, JSON.stringify({ ...original, id: 'other-tab', sequence: 2 }));
		expect(readState.undoMarkAllRead(oldId)).toBe(false);
		expect(readState.bulkUndoId).toContain('other-tab');
		expect(readState.isUnread(first)).toBe(false);
	});

	it('does not resurrect an undone reset when a stale tab writes it back', async () => {
		vi.spyOn(Date, 'now').mockReturnValue(noon);
		readState.setAccount(null);
		readState.markAllRead([]);
		const reset = localStorage.getItem(guestOperationKey)!;
		expect(readState.undoMarkAllRead(readState.bulkUndoId!)).toBe(true);
		const reverted = localStorage.getItem(guestOperationKey)!;
		storeGuestOperation(reset, reverted);
		expect(localStorage.getItem(guestOperationKey)).toBe(reverted);
		expect(readState.bulkUndoId).toBeNull();

		vi.resetModules();
		const nextVisit = (await import('$lib/read-state.svelte')).readState;
		nextVisit.setAccount(null);
		expect(nextVisit.isUnread(first)).toBe(true);
		expect(nextVisit.bulkUndoId).toBeNull();
	});

	it('converges after concurrent resets and undos of the same previous cutoff', () => {
		readState.setAccount(null);
		const reset = (id: string) => JSON.stringify({ sequence: 2, id, coverage: { through: noon, ahead: {} }, previous: emptyCoverage });
		const undone = JSON.stringify({ sequence: 2, id: 'undo', coverage: emptyCoverage, previous: null });

		storeGuestOperation(undone);
		expect(readState.isUnread(first)).toBe(true);
		storeGuestOperation(reset('a'));
		expect(readState.isUnread(first)).toBe(false);
		storeGuestOperation(reset('z'));
		expect(readState.bulkUndoId).toMatch(/:z$/);
		storeGuestOperation(reset('a'));
		storeGuestOperation(undone);
		expect(localStorage.getItem(guestOperationKey)).toBe(reset('z'));
	});

	it('drops bulk state when browser storage is cleared', () => {
		readState.setAccount(null);
		readState.markAllRead([]);
		localStorage.clear();
		readState.syncStorage(new StorageEvent('storage', { storageArea: localStorage }));
		expect(readState.isUnread(first)).toBe(true);
		expect(readState.bulkUndoId).toBeNull();
	});

	it('ignores malformed bulk operations in storage', () => {
		const valid = { sequence: 1, id: 'valid', coverage: { through: noon, ahead: {} }, previous: emptyCoverage };
		const invalid = [
			{ ...valid, sequence: '1' }, { ...valid, sequence: 0 }, { ...valid, id: null }, { ...valid, coverage: null },
			{ ...valid, coverage: { through: 'noon', ahead: {} } }, { ...valid, coverage: { through: noon, ahead: null } },
			{ ...valid, coverage: { through: noon, ahead: 'invalid' } }, { ...valid, coverage: { through: noon, ahead: [] } },
			{ ...valid, coverage: { through: noon, ahead: { [first.id]: 'invalid' } } }, { ...valid, previous: {} }
		];
		for (const value of ['malformed', ...invalid.map(value => JSON.stringify(value))]) {
			storeGuestOperation(value);
			readState.setAccount(null);
			expect(readState.isUnread(first)).toBe(true);
			expect(readState.bulkUndoId).toBeNull();
		}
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
