import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockConfig, getOverview, mockAuth, fetchLedger, fetchArchiveMeta, fetchArchiveIndex, fetchDiscussionNavigation } =
	vi.hoisted(() => ({
	mockConfig: {
		repo: { owner: 'o', name: 'r' },
		admins: { logins: ['root'], badgeLabel: 'ADMIN' },
		badges: {
			Moderator: ['mod', 'both'],
			Contributor: ['both']
		} as Record<string, string[]>,
		content: {
			topics: { include: [] as string[], exclude: [] as string[], restricted: ['announcements'] }
		},
		rep: {
			enabled: false,
			gains: { post: 5, comment: 2, answerAccepted: 15 },
			dailyCaps: { post: 25, comment: 10 },
			topics: {} as Record<string, number>,
			onViolation: 'move',
			fallbackTopic: 'general',
			exemptMaintainers: true,
			dataBranch: 'data'
		},
		archive: { enabled: false, dataBranch: 'data' }
	},
	getOverview: vi.fn(),
	mockAuth: { viewer: null as { login: string } | null, signedIn: true },
	fetchLedger: vi.fn(),
	fetchArchiveMeta: vi.fn(),
	fetchArchiveIndex: vi.fn(),
	fetchDiscussionNavigation: vi.fn()
}));

vi.mock('$lib/config', () => ({ forumConfig: mockConfig }));
vi.mock('$lib/github/api', () => ({ getOverview }));
vi.mock('$lib/github/auth.svelte', () => ({ auth: mockAuth }));
vi.mock('$lib/rep/ledger', () => ({ fetchLedger }));
vi.mock('$lib/archive/client', () => ({ fetchArchiveMeta, fetchArchiveIndex, fetchDiscussionNavigation }));
// pass-through swr: run the fetcher and apply the fresh result
vi.mock('$lib/cache', () => ({
	swr: async <T,>(
		_key: string,
		fetcher: () => Promise<T>,
		apply: (data: T, meta: { fromCache: boolean }) => void
	) => apply(await fetcher(), { fromCache: false })
}));

let mod: typeof import('$lib/ui.svelte');

const cats = [
	{ id: '1', slug: 'general' },
	{ id: '2', slug: 'announcements' }
];
const feed = { totalCount: 1, pageInfo: { endCursor: null, hasNextPage: false }, nodes: [] };

beforeEach(async () => {
	vi.resetModules();
	getOverview.mockReset().mockResolvedValue({
		categories: cats,
		viewerPermission: 'READ',
		discussions: feed,
		pinned: [{ id: 'p1' }]
	});
	mockConfig.rep.enabled = false;
	mockConfig.rep.topics = {};
	mockConfig.rep.exemptMaintainers = true;
	mockConfig.archive.enabled = false;
	mockConfig.content.topics.include = [];
	mockConfig.content.topics.exclude = [];
	mockAuth.viewer = { login: 'guest' };
	mockAuth.signedIn = true;
	fetchLedger.mockReset().mockResolvedValue(null);
	fetchArchiveMeta.mockReset().mockResolvedValue(null);
	fetchArchiveIndex.mockReset().mockResolvedValue(null);
	fetchDiscussionNavigation.mockReset().mockImplementation(async (meta) =>
		meta?.navigation ?? (meta?.sections ? { sections: meta.sections, categorySlugs: [] } : null)
	);
	localStorage.clear();
	document.documentElement.className = '';
	mod = await import('$lib/ui.svelte');
});

describe('loadOverview', () => {
	it('populates categories, permission, and the home feed', async () => {
		await mod.loadOverview();
		expect(mod.ui.categories).toEqual(cats);
		expect(mod.ui.viewerPermission).toBe('READ');
		expect(mod.ui.home).toEqual(feed);
		expect(mod.ui.pinned).toEqual([{ id: 'p1' }]);
		expect(mod.ui.categoriesLoaded).toBe(true);
		expect(getOverview).toHaveBeenCalledWith({ fresh: false });
	});

	it('revalidates with a fresh fetch on later calls', async () => {
		await mod.loadOverview();
		await mod.loadOverview();
		expect(getOverview).toHaveBeenLastCalledWith({ fresh: true });
	});

	it('uses the site navigation snapshot even when the discussion archive is disabled', async () => {
		const sections = [{ name: 'News', categorySlugs: ['announcements'] }];
		fetchDiscussionNavigation.mockResolvedValue({ sections, categorySlugs: ['announcements', 'general'] });
		await mod.loadOverview();
		expect(fetchArchiveMeta).not.toHaveBeenCalled();
		expect(fetchDiscussionNavigation).toHaveBeenCalledWith(null);
		expect(mod.ui.sections).toEqual(sections);
		expect(mod.ui.categories).toEqual([cats[1], cats[0]]);
	});

	it('ignores a topology response after the signed-in account changes', async () => {
		fetchDiscussionNavigation.mockImplementation(async () => {
			mockAuth.viewer = { login: 'another' };
			return { sections: [{ name: 'Obsolete', categorySlugs: ['general'] }], categorySlugs: ['general'] };
		});
		await mod.loadOverview();
		expect(getOverview).not.toHaveBeenCalled();
		expect(mod.ui.sections).toEqual([]);
	});

	it('removes confirmed deletions from the current feed and pins exactly once', async () => {
		mod.removeDeletedDiscussionsFromOverview();
		expect(mod.ui.home).toBeNull();
		const removed = { id: 'deleted', number: 1 };
		const kept = { id: 'kept', number: 2 };
		const discussions = { ...feed, totalCount: 5, nodes: [removed, kept] };
		getOverview.mockResolvedValue({ categories: cats, viewerPermission: 'READ', discussions, pinned: [removed, kept] });
		await mod.loadOverview();
		const { rememberDeletedDiscussion } = await import('$lib/discussion-deletions');
		rememberDeletedDiscussion(1);
		mod.removeDeletedDiscussionsFromOverview();
		mod.removeDeletedDiscussionsFromOverview();
		expect(mod.ui.home).toEqual({ ...discussions, totalCount: 4, nodes: [kept] });
		expect(mod.ui.pinned).toEqual([kept]);
	});

	it('updates both overview copies of a discussion and preserves the edit on an older reload', async () => {
		mod.refreshEditedDiscussionInOverview(1);
		const category = { id: '1', slug: 'general', name: 'General', description: null, emojiHTML: '', isAnswerable: false };
		const post = { id: 'p1', number: 1, title: 'Old title', updatedAt: '2026-12-03T19:30:00Z', category };
		const other = { id: 'p2', number: 2, title: 'Other discussion', category };
		const overview = { categories: cats, viewerPermission: 'ADMIN', discussions: { ...feed, nodes: [post, other] }, pinned: [post] };
		getOverview.mockResolvedValue(overview);
		await mod.loadOverview();
		const { rememberDiscussionEdit } = await import('$lib/discussion-edits');
		rememberDiscussionEdit(post, { title: 'Updated title', body: 'Body', bodyHTML: '<p>Body</p>', updatedAt: '2026-12-03T20:00:00Z', lastEditedAt: null, category });
		mod.refreshEditedDiscussionInOverview(1);
		expect(mod.ui.home?.nodes.map((node) => node.title)).toEqual(['Updated title', 'Other discussion']);
		expect(mod.ui.pinned[0].title).toBe('Updated title');
		await mod.loadOverview();
		expect(mod.ui.home?.nodes[0].title).toBe('Updated title');
		expect(mod.ui.pinned[0].title).toBe('Updated title');
	});

	it('ignores an obsolete live overview after the account changes', async () => {
		const overview = { categories: cats, viewerPermission: 'ADMIN', discussions: feed, pinned: [] };
		getOverview.mockImplementation(async () => {
			mockAuth.viewer = { login: 'next' };
			return overview;
		});
		await mod.loadOverview();
		expect(mod.ui.categoriesLoaded).toBe(false);
		expect(mod.ui.viewerPermission).toBe('READ');
	});

	it('reports a failed live overview and ignores a later failure after sign-out', async () => {
		getOverview.mockRejectedValueOnce(new Error('offline'));
		await mod.loadOverview();
		expect(mod.ui.archiveError).toBe(true);

		getOverview.mockImplementation(async () => {
			mockAuth.viewer = null;
			throw new Error('obsolete');
		});
		await mod.loadOverview();
		expect(mod.ui.archiveError).toBe(false);
	});
});

describe('discussion pin management', () => {
	it('offers pin management only to the current signed-in GitHub moderator', async () => {
		expect(mod.canManageDiscussionPins()).toBe(false);
		await mod.loadOverview();
		expect(mod.canManageDiscussionPins()).toBe(false);
		getOverview.mockResolvedValue({ categories: cats, viewerPermission: 'ADMIN', discussions: feed, pinned: [] });
		await mod.loadOverview();
		expect(mod.canManageDiscussionPins()).toBe(true);
		mockAuth.viewer = { login: 'next' };
		expect(mod.canManageDiscussionPins()).toBe(false);
		await mod.loadOverview();
		mockAuth.signedIn = false;
		expect(mod.canManageDiscussionPins()).toBe(false);
	});

	it('revalidates pins once after returning from GitHub and applies the current pin set', async () => {
		await mod.loadOverview();
		await mod.refreshAfterPinManagementVisit();
		expect(getOverview).toHaveBeenCalledTimes(1);
		expect(mod.ui.pinned).toEqual([{ id: 'p1' }]);

		mod.rememberPinManagementVisit();
		getOverview.mockResolvedValue({ categories: cats, viewerPermission: 'ADMIN', discussions: feed, pinned: [] });
		await mod.refreshAfterPinManagementVisit();
		await mod.refreshAfterPinManagementVisit();
		expect(getOverview).toHaveBeenCalledTimes(2);
		expect(getOverview).toHaveBeenLastCalledWith({ fresh: true });
		expect(mod.ui.pinned).toEqual([]);
	});

	it('drops a pending refresh after sign-out or an account change', async () => {
		mod.rememberPinManagementVisit();
		mockAuth.signedIn = false;
		await mod.refreshAfterPinManagementVisit();
		mockAuth.signedIn = true;
		mod.rememberPinManagementVisit();
		mockAuth.viewer = { login: 'next' };
		await mod.refreshAfterPinManagementVisit();
		mockAuth.viewer = null;
		mod.rememberPinManagementVisit();
		await mod.refreshAfterPinManagementVisit();
		expect(getOverview).not.toHaveBeenCalled();
	});
});

describe('isAdmin', () => {
	it('matches configured logins only', () => {
		expect(mod.isAdmin('root')).toBe(true);
		expect(mod.isAdmin('guest')).toBe(false);
		expect(mod.isAdmin(null)).toBe(false);
		expect(mod.isAdmin(undefined)).toBe(false);
	});
});

describe('badgesFor', () => {
	it('collects every badge a user holds', () => {
		expect(mod.badgesFor('mod')).toEqual(['Moderator']);
		expect(mod.badgesFor('both')).toEqual(['Moderator', 'Contributor']);
		expect(mod.badgesFor('nobody')).toEqual([]);
	});
});

describe('permissions', () => {
	it('isMaintainer reflects write access', () => {
		expect(mod.isMaintainer()).toBe(false);
		mod.ui.viewerPermission = 'WRITE';
		expect(mod.isMaintainer()).toBe(true);
		mod.ui.viewerPermission = 'ADMIN';
		expect(mod.isMaintainer()).toBe(true);
	});

	it('canPostIn gates restricted topics by maintainership', () => {
		expect(mod.canPostIn({ slug: 'general' })).toBe(true);
		expect(mod.canPostIn({ slug: 'announcements' })).toBe(false);
		mod.ui.viewerPermission = 'MAINTAIN';
		expect(mod.canPostIn({ slug: 'announcements' })).toBe(true);
	});

	it('postableCategories filters restricted topics for readers', async () => {
		await mod.loadOverview();
		expect(mod.postableCategories().map((c) => c.slug)).toEqual(['general']);
		mod.ui.viewerPermission = 'WRITE';
		expect(mod.postableCategories().map((c) => c.slug)).toEqual(['general', 'announcements']);
	});
});

describe('archive mode', () => {
	const meta = {
		archivedAt: 'T',
		categories: [
			{ id: '1', slug: 'general' },
			{ id: '9', slug: 'hidden' }
		],
		pinned: [
			{ id: 'p1', category: { slug: 'general' } },
			{ id: 'p2', category: { slug: 'hidden' } }
		]
	};
	const index = {
		archivedAt: 'T',
		discussions: [
			{ id: 'a1', category: { slug: 'general' } },
			{ id: 'a2', category: { slug: 'hidden' } }
		]
	};

	describe('archiveMode', () => {
		it('is on only when the archive is enabled and the visitor is signed out', () => {
			expect(mod.archiveMode()).toBe(false);
			mockConfig.archive.enabled = true;
			expect(mod.archiveMode()).toBe(false);
			mockAuth.signedIn = false;
			expect(mod.archiveMode()).toBe(true);
			mockConfig.archive.enabled = false;
			expect(mod.archiveMode()).toBe(false);
		});
	});

	describe('loadOverview from the archive', () => {
		beforeEach(() => {
			mockConfig.archive.enabled = true;
			mockAuth.signedIn = false;
		});

		it('boots categories, feed, and pins from the snapshot with topic filtering', async () => {
			mockAuth.viewer = null;
			mockConfig.content.topics.exclude = ['hidden'];
			fetchArchiveMeta.mockResolvedValue(meta);
			fetchArchiveIndex.mockResolvedValue(index);
			await mod.loadOverview();
			expect(getOverview).not.toHaveBeenCalled();
			expect(mod.ui.categories.map((c) => c.slug)).toEqual(['general']);
			expect(mod.ui.sections).toEqual([]);
			expect(mod.ui.home?.nodes.map((d) => d.id)).toEqual(['a1']);
			expect(mod.ui.home?.pageInfo.hasNextPage).toBe(false);
			expect(mod.ui.pinned.map((p) => p.id)).toEqual(['p1']);
			expect(mod.ui.viewerPermission).toBe('READ');
			expect(mod.ui.categoriesLoaded).toBe(true);
			expect(mod.ui.bootedFromArchive).toBe(true);
		});

		it('applies include-list topic filtering', async () => {
			mockConfig.content.topics.include = ['hidden'];
			fetchArchiveMeta.mockResolvedValue(meta);
			fetchArchiveIndex.mockResolvedValue(index);
			await mod.loadOverview();
			expect(mod.ui.categories.map((c) => c.slug)).toEqual(['hidden']);
			expect(mod.ui.home?.nodes.map((d) => d.id)).toEqual(['a2']);
		});

		it('leaves the sign-in prompt up when no archive exists yet', async () => {
			await mod.loadOverview();
			expect(mod.ui.categoriesLoaded).toBe(false);
			expect(mod.ui.bootedFromArchive).toBe(false);
		});

		it('re-boots from the live API after signing in', async () => {
			fetchArchiveMeta.mockResolvedValue(meta);
			fetchArchiveIndex.mockResolvedValue(index);
			await mod.loadOverview();
			expect(mod.ui.bootedFromArchive).toBe(true);
			mockAuth.signedIn = true;
			await mod.loadOverview();
			// archive boot doesn't count as data worth revalidating "freshly"
			expect(getOverview).toHaveBeenCalledWith({ fresh: false });
			expect(mod.ui.bootedFromArchive).toBe(false);
			expect(mod.ui.viewerPermission).toBe('READ');
			expect(mod.ui.categories).toEqual(cats);
		});

		it('uses archived sections across sign-in and respects an explicitly empty section list', async () => {
			const sections = [{ name: 'Sensors', categorySlugs: ['general'] }];
			fetchArchiveMeta.mockResolvedValue({ ...meta, sections });
			fetchArchiveIndex.mockResolvedValue(index);
			await mod.loadOverview();
			expect(mod.ui.sections).toEqual(sections);

			mockAuth.signedIn = true;
			await mod.loadOverview();
			expect(mod.ui.sections).toEqual(sections);

			fetchArchiveMeta.mockResolvedValue({ ...meta, sections: [] });
			await mod.loadOverview();
			expect(mod.ui.sections).toEqual([]);
		});

		it('preserves newer source topic ordering for archived readers and ignores a stale guest response', async () => {
			const navigation = { sections: [], categorySlugs: ['hidden', 'general'] };
			fetchArchiveMeta.mockResolvedValue({ ...meta, navigation });
			fetchArchiveIndex.mockResolvedValue(index);
			await mod.loadOverview();
			expect(mod.ui.categories.map(({ slug }) => slug)).toEqual(['hidden', 'general']);
			fetchDiscussionNavigation.mockImplementationOnce(async () => {
				mockAuth.signedIn = true;
				return { sections: [{ name: 'Obsolete', categorySlugs: ['general'] }], categorySlugs: ['general'] };
			});
			await mod.loadOverview();
			expect(mod.ui.sections).toEqual([]);
		});

		it('keeps deletions out of archived pins and the merged live feed', async () => {
			const post = (number: number) => ({ id: `post-${number}`, number, category: { slug: 'general' } });
			const archived = { ...index, discussions: [post(1), post(2), post(3), post(4)] };
			fetchArchiveMeta.mockResolvedValue({ ...meta, pinned: [post(3), post(4)] });
			fetchArchiveIndex.mockResolvedValue(archived);
			const { rememberDeletedDiscussion } = await import('$lib/discussion-deletions');
			rememberDeletedDiscussion(2);
			rememberDeletedDiscussion(3);
			await mod.loadOverview();
			expect(mod.ui.home?.totalCount).toBe(2);
			expect(mod.ui.home?.nodes.map(({ number }) => number)).toEqual([1, 4]);
			expect(mod.ui.pinned.map(({ number }) => number)).toEqual([4]);

			mockAuth.signedIn = true;
			getOverview.mockResolvedValue({
				categories: cats, viewerPermission: 'READ',
				discussions: { ...feed, totalCount: 5, nodes: [post(5), post(2), post(1)] },
				pinned: [post(2), post(5)]
			});
			await mod.loadOverview();
			expect(mod.ui.home?.totalCount).toBe(4);
			expect(mod.ui.home?.nodes.map(({ number }) => number)).toEqual([5, 1, 4]);
			expect(mod.ui.pinned.map(({ number }) => number)).toEqual([5]);
		});

		it('drops an archive response if the reader signs in during the request', async () => {
			fetchArchiveMeta.mockResolvedValue(meta);
			fetchArchiveIndex.mockImplementation(async () => {
				mockAuth.signedIn = true;
				return index;
			});
			await mod.loadOverview();
			expect(mod.ui.home).toBeNull();
		});

		it('keeps older discussions after sign-in while showing new live posts once', async () => {
			mockAuth.signedIn = true;
			mockConfig.content.topics.exclude = ['hidden'];
			fetchArchiveIndex.mockResolvedValue({
				...index,
				discussions: [...index.discussions, { id: 'older', category: { slug: 'general' } }]
			});
			getOverview.mockResolvedValue({
				categories: cats,
				viewerPermission: 'READ',
				discussions: { ...feed, nodes: [{ id: 'new' }, index.discussions[0]] },
				pinned: []
			});
			await mod.loadOverview();
			expect(mod.ui.home?.nodes.map((post) => post.id)).toEqual(['new', 'a1', 'older']);
			expect(mod.ui.home?.totalCount).toBe(3);
		});

		it('skips live requests if the account signs out while loading the archives', async () => {
			mockAuth.signedIn = true;
			fetchArchiveIndex.mockImplementation(async () => {
				mockAuth.signedIn = false;
				return index;
			});
			await mod.loadOverview();
			expect(getOverview).not.toHaveBeenCalled();
		});
	});
});

describe('reputation', () => {
	const ledger = { version: 1 as const, updatedAt: 'T', users: { guest: 12, root: 0 } };

	const enableRep = () => {
		mockConfig.rep.enabled = true;
		mockConfig.rep.topics = { showcase: 50 };
	};

	describe('loadRep', () => {
		it('is a no-op when the feature is disabled', async () => {
			await mod.loadRep();
			expect(fetchLedger).not.toHaveBeenCalled();
			expect(mod.ui.repLoaded).toBe(false);
		});

		it('loads the ledger once', async () => {
			enableRep();
			fetchLedger.mockResolvedValue(ledger);
			await mod.loadRep();
			await mod.loadRep();
			expect(fetchLedger).toHaveBeenCalledTimes(1);
			expect(mod.ui.repLedger).toEqual(ledger);
			expect(mod.ui.repLoaded).toBe(true);
		});
	});

	describe('repFor', () => {
		it('returns null when disabled, 0 before the ledger loads', async () => {
			expect(mod.repFor('guest')).toBeNull();
			enableRep();
			expect(mod.repFor('guest')).toBe(0);
		});

		it('reads rep from the loaded ledger', async () => {
			enableRep();
			fetchLedger.mockResolvedValue(ledger);
			await mod.loadRep();
			expect(mod.repFor('guest')).toBe(12);
			expect(mod.repFor('stranger')).toBe(0);
		});
	});

	describe('repRequirement', () => {
		it('mirrors the configured thresholds when enabled', () => {
			expect(mod.repRequirement('showcase')).toBe(0);
			enableRep();
			expect(mod.repRequirement('showcase')).toBe(50);
			expect(mod.repRequirement('general')).toBe(0);
		});
	});

	describe('canPostIn with rep gates', () => {
		beforeEach(() => enableRep());

		it('fails open while the ledger is unavailable', () => {
			expect(mod.canPostIn({ slug: 'showcase' })).toBe(true);
		});

		it('gates by the viewer rep once the ledger is loaded', async () => {
			fetchLedger.mockResolvedValue(ledger);
			await mod.loadRep();
			expect(mod.canPostIn({ slug: 'showcase' })).toBe(false);
			expect(mod.canPostIn({ slug: 'general' })).toBe(true);
			mod.ui.repLedger = { ...ledger, users: { guest: 50 } };
			expect(mod.canPostIn({ slug: 'showcase' })).toBe(true);
		});

		it('exempts maintainers unless configured otherwise', async () => {
			fetchLedger.mockResolvedValue(ledger);
			await mod.loadRep();
			mod.ui.viewerPermission = 'WRITE';
			expect(mod.canPostIn({ slug: 'showcase' })).toBe(true);
			mockConfig.rep.exemptMaintainers = false;
			expect(mod.canPostIn({ slug: 'showcase' })).toBe(false);
		});

		it('exempts config admins', async () => {
			fetchLedger.mockResolvedValue(ledger);
			await mod.loadRep();
			mockAuth.viewer = { login: 'root' };
			expect(mod.canPostIn({ slug: 'showcase' })).toBe(true);
		});

		it('still enforces maintainer-only topics regardless of rep', async () => {
			fetchLedger.mockResolvedValue({ ...ledger, users: { guest: 999 } });
			await mod.loadRep();
			expect(mod.canPostIn({ slug: 'announcements' })).toBe(false);
		});
	});
});

describe('toggleTheme', () => {
	it('toggles the dark class and persists the choice', () => {
		mod.toggleTheme();
		expect(document.documentElement.classList.contains('dark')).toBe(true);
		expect(localStorage.getItem('dk:theme')).toBe('dark');
		mod.toggleTheme();
		expect(document.documentElement.classList.contains('dark')).toBe(false);
		expect(localStorage.getItem('dk:theme')).toBe('light');
	});
});
