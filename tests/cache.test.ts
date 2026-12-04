import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockConfig } = vi.hoisted(() => ({
	mockConfig: { repo: { owner: 'Example', name: 'Forum' }, cache: { enabled: true, ttlSeconds: 3600 } }
}));
vi.mock('$lib/config', () => ({ forumConfig: mockConfig }));

let cache: typeof import('$lib/cache');
const guestPrefix = 'dk:cache:example/forum:v4:guest:';

beforeEach(async () => {
	vi.resetModules();
	localStorage.clear();
	mockConfig.repo = { owner: 'Example', name: 'Forum' };
	mockConfig.cache = { enabled: true, ttlSeconds: 3600 };
	cache = await import('$lib/cache');
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe('read/write round-trip', () => {
	it('stores and retrieves values', () => {
		cache.writeCache('k', { a: 1 });
		expect(cache.readCache('k')).toEqual({ a: 1 });
	});

	it('returns null for missing keys', () => {
		expect(cache.readCache('missing')).toBeNull();
	});

	it('is a no-op when disabled', () => {
		mockConfig.cache.enabled = false;
		cache.writeCache('k', 1);
		expect(localStorage.length).toBe(0);
		localStorage.setItem(`${guestPrefix}k`, JSON.stringify({ t: Date.now(), data: 1 }));
		expect(cache.readCache('k')).toBeNull();
	});

	it('drops corrupt entries', () => {
		localStorage.setItem(`${guestPrefix}bad`, 'not json');
		expect(cache.readCache('bad')).toBeNull();
		expect(localStorage.getItem(`${guestPrefix}bad`)).toBeNull();
	});

	it('drops entries without a numeric timestamp', () => {
		localStorage.setItem(`${guestPrefix}odd`, JSON.stringify({ data: 1 }));
		expect(cache.readCache('odd')).toBeNull();
	});

	it('expires entries past the TTL', () => {
		vi.useFakeTimers();
		cache.writeCache('k', 'v');
		vi.advanceTimersByTime(3601 * 1000);
		expect(cache.readCache('k')).toBeNull();
		expect(localStorage.getItem(`${guestPrefix}k`)).toBeNull();
	});
});

describe('cache scoping', () => {
	it('isolates entries per user and keeps guest distinct from a GitHub account', () => {
		cache.setCacheScope('Guest');
		cache.writeCache('k', 'account-data');
		cache.setCacheScope('bob');
		expect(cache.readCache('k')).toBeNull();
		cache.setCacheScope('guest');
		expect(cache.readCache('k')).toBe('account-data');
		cache.setCacheScope(null);
		expect(cache.readCache('k')).toBeNull();
	});

	it('isolates different discussion repositories sharing the same origin', async () => {
		cache.setCacheScope('alice');
		cache.writeCache('overview', { viewerPermission: 'ADMIN' });

		vi.resetModules();
		mockConfig.repo = { owner: 'Example', name: 'OtherForum' };
		const other = await import('$lib/cache');
		other.setCacheScope('alice');
		expect(other.readCache('overview')).toBeNull();
		other.writeCache('overview', { viewerPermission: 'READ' });

		expect(cache.readCache('overview')).toEqual({ viewerPermission: 'ADMIN' });
		expect(other.readCache('overview')).toEqual({ viewerPermission: 'READ' });
		cache.clearCache();
		expect(cache.readCache('overview')).toBeNull();
		expect(other.readCache('overview')).toEqual({ viewerPermission: 'READ' });
	});

	it('ignores old entries that did not identify their repository', () => {
		localStorage.setItem('dk:cache:v3:anon:overview', JSON.stringify({ t: Date.now(), data: { viewerPermission: 'ADMIN' } }));
		expect(cache.readCache('overview')).toBeNull();
	});
});

describe('quota handling', () => {
	it('prunes the oldest entries and retries the write', () => {
		vi.useFakeTimers();
		cache.writeCache('old', 1);
		vi.advanceTimersByTime(1000);
		cache.writeCache('new', 2);
		localStorage.setItem(`${guestPrefix}corrupt`, 'junk'); // treated as oldest
		localStorage.setItem(`${guestPrefix}no-t`, JSON.stringify({ data: 1 })); // also oldest
		const otherRepo = 'dk:cache:example/otherforum:v4:guest:old';
		localStorage.setItem(otherRepo, JSON.stringify({ t: 0, data: 'other' }));
		localStorage.setItem('unrelated', 'kept');

		const original = Storage.prototype.setItem;
		const spy = vi
			.spyOn(Storage.prototype, 'setItem')
			.mockImplementationOnce(() => {
				throw new DOMException('quota', 'QuotaExceededError');
			});
		spy.mockImplementation(original as never);

		cache.writeCache('k', 3);
		expect(cache.readCache('k')).toBe(3);
		// oldest half evicted (the two unreadable zero-timestamp entries)
		expect(localStorage.getItem(`${guestPrefix}corrupt`)).toBeNull();
		expect(localStorage.getItem(`${guestPrefix}no-t`)).toBeNull();
		expect(cache.readCache('old')).toBe(1);
		expect(cache.readCache('new')).toBe(2);
		expect(localStorage.getItem('unrelated')).toBe('kept');
		expect(localStorage.getItem(otherRepo)).not.toBeNull();
	});

	it('degrades to network-only when storage stays full', () => {
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new DOMException('quota', 'QuotaExceededError');
		});
		expect(() => cache.writeCache('k', 1)).not.toThrow();
		expect(cache.readCache('k')).toBeNull();
	});
});

describe('invalidateCache', () => {
	it('removes matching prefixes for the current user only', () => {
		cache.writeCache('discussions:all', 1);
		cache.writeCache('discussions:cat:X', 2);
		cache.writeCache('meta', 3);
		cache.setCacheScope('alice');
		cache.writeCache('discussions:all', 4);
		cache.setCacheScope(null);

		cache.invalidateCache('discussions');
		expect(cache.readCache('discussions:all')).toBeNull();
		expect(cache.readCache('discussions:cat:X')).toBeNull();
		expect(cache.readCache('meta')).toBe(3);
		cache.setCacheScope('alice');
		expect(cache.readCache('discussions:all')).toBe(4);
	});
});

describe('clearCache', () => {
	it('wipes this repository across scopes and versions along with unscoped legacy keys', () => {
		cache.writeCache('k', 1);
		cache.setCacheScope('alice');
		cache.writeCache('k', 2);
		localStorage.setItem('dk:cache:v0:anon:legacy', 'x');
		localStorage.setItem('dk:cache:example/forum:v0:guest:legacy', 'x');
		localStorage.setItem('dk:cache:example/other:v4:guest:k', 'keep');
		localStorage.setItem('dk:token', 'keep');

		cache.clearCache();
		expect(Object.keys(localStorage)).toEqual(['dk:cache:example/other:v4:guest:k', 'dk:token']);
	});
});

describe('swr', () => {
	it('applies cached data first, then the fresh result', async () => {
		cache.writeCache('k', 'stale');
		const apply = vi.fn();
		await cache.swr('k', async () => 'fresh', apply);
		expect(apply.mock.calls).toEqual([
			['stale', { fromCache: true }],
			['fresh', { fromCache: false }]
		]);
		expect(cache.readCache('k')).toBe('fresh');
	});

	it('applies only the fresh result on a cold cache', async () => {
		const apply = vi.fn();
		await cache.swr('k', async () => 'fresh', apply);
		expect(apply.mock.calls).toEqual([['fresh', { fromCache: false }]]);
	});

	it('does not store or apply a response after switching accounts', async () => {
		cache.setCacheScope('alice');
		const apply = vi.fn();
		await cache.swr('k', async () => {
			cache.setCacheScope('bob');
			return 'alice data';
		}, apply);
		expect(apply).not.toHaveBeenCalled();
		expect(cache.readCache('k')).toBeNull();
	});

	it('keeps stale data when revalidation fails', async () => {
		cache.writeCache('k', 'stale');
		const apply = vi.fn();
		await cache.swr(
			'k',
			async () => {
				throw new Error('offline');
			},
			apply
		);
		expect(apply).toHaveBeenCalledTimes(1);
		expect(apply).toHaveBeenCalledWith('stale', { fromCache: true });
	});

	it('rethrows when there is nothing cached to fall back on', async () => {
		await expect(
			cache.swr(
				'k',
				async () => {
					throw new Error('offline');
				},
				vi.fn()
			)
		).rejects.toThrow('offline');
	});
});
