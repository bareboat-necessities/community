import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiscussionDraft } from '$lib/discussion-draft';

const { mockConfig } = vi.hoisted(() => ({ mockConfig: { repo: { owner: 'ExampleOrg', name: 'Forum' } } }));
vi.mock('$lib/config', () => ({ forumConfig: mockConfig }));

const key = 'dk:discussion-draft:v1:exampleorg/forum:morgan';
const empty = { title: '', body: '', sectionChoice: '', topicChoice: null, entryTopic: null } satisfies DiscussionDraft;
const filled = {
	title: '  Wiring question ', body: '\n````\nconsole output\n````\n\n', sectionChoice: 'sensors',
	topicChoice: 'D_topic', entryTopic: 'sensors'
} satisfies DiscussionDraft;
let storage: typeof import('$lib/discussion-draft');

beforeEach(async () => {
	localStorage.clear();
	mockConfig.repo = { owner: 'ExampleOrg', name: 'Forum' };
	vi.resetModules();
	storage = await import('$lib/discussion-draft');
});

afterEach(() => vi.restoreAllMocks());

describe('discussion draft storage', () => {
	it('round-trips editor state and whitespace after reopening the forum', async () => {
		expect(storage.readDiscussionDraft('Morgan')).toBeNull();
		storage.saveDiscussionDraft('Morgan', filled);
		expect(JSON.parse(localStorage.getItem(key)!)).toEqual(filled);
		vi.resetModules();
		const nextVisit = await import('$lib/discussion-draft');
		expect(nextVisit.readDiscussionDraft('morgan')).toEqual(filled);
	});

	it('isolates drafts by normalized account and repository', () => {
		storage.saveDiscussionDraft('Morgan', filled);
		expect(storage.readDiscussionDraft('Other')).toBeNull();
		mockConfig.repo.name = 'Another';
		expect(storage.readDiscussionDraft('Morgan')).toBeNull();
		mockConfig.repo.name = 'forum';
		expect(storage.readDiscussionDraft('MORGAN')).toEqual(filled);
	});

	it('retains title-only, body-only, and section-only drafts', () => {
		for (const partial of [{ title: 'Title' }, { body: 'Body' }, { sectionChoice: 'developers' }]) {
			const draft = { ...empty, ...partial };
			storage.saveDiscussionDraft('Morgan', draft);
			expect(storage.readDiscussionDraft('Morgan')).toEqual(draft);
		}
	});

	it('retains explicit topic selection and clearing even before text is entered', () => {
		for (const topicChoice of ['D_topic', '']) {
			const draft = { ...empty, topicChoice, entryTopic: 'q-a' };
			storage.saveDiscussionDraft('Morgan', draft);
			expect(storage.readDiscussionDraft('Morgan')).toEqual(draft);
		}
	});

	it('does not save a blank draft or the entry topic alone', () => {
		storage.saveDiscussionDraft('Morgan', filled);
		storage.saveDiscussionDraft('Morgan', { ...empty, title: ' ', body: '\n', entryTopic: 'q-a' });
		expect(storage.readDiscussionDraft('Morgan')).toBeNull();
		expect(localStorage.getItem(key)).toBeNull();
	});

	it('clears only the published account draft', () => {
		storage.saveDiscussionDraft('Morgan', filled);
		storage.saveDiscussionDraft('Other', filled);
		storage.clearDiscussionDraft('morgan');
		expect(storage.readDiscussionDraft('Morgan')).toBeNull();
		expect(storage.readDiscussionDraft('Other')).toEqual(filled);
	});

	it.each([
		'not JSON',
		JSON.stringify({ ...filled, title: null }),
		JSON.stringify({ ...filled, body: 42 }),
		JSON.stringify({ ...filled, sectionChoice: [] }),
		JSON.stringify({ ...filled, topicChoice: false }),
		JSON.stringify({ ...filled, entryTopic: undefined })
	])('ignores corrupted stored data (%j)', (saved) => {
		localStorage.setItem(key, saved);
		expect(storage.readDiscussionDraft('Morgan')).toBeNull();
	});

	it('keeps the newest edit in memory if storage writes fail and resumes persistence when available', () => {
		storage.saveDiscussionDraft('Morgan', filled);
		const writes = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
		const edited = { ...filled, body: 'Latest edit\n' };
		storage.saveDiscussionDraft('Morgan', edited);
		const pending = storage.readDiscussionDraft('Morgan');
		expect(pending).toEqual(edited);
		pending!.title = 'Changed copy';
		expect(storage.readDiscussionDraft('Morgan')).toEqual(edited);
		expect(storage.readDiscussionDraft('Other')).toBeNull();
		expect(JSON.parse(localStorage.getItem(key)!)).toEqual(filled);
		writes.mockRestore();
		storage.saveDiscussionDraft('Morgan', edited);
		expect(JSON.parse(localStorage.getItem(key)!)).toEqual(edited);
	});

	it('does not restore an already-cleared draft if storage removal fails', () => {
		storage.saveDiscussionDraft('Morgan', filled);
		const removals = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('blocked'); });
		storage.clearDiscussionDraft('Morgan');
		expect(storage.readDiscussionDraft('Morgan')).toBeNull();
		removals.mockRestore();
		storage.clearDiscussionDraft('Morgan');
		expect(localStorage.getItem(key)).toBeNull();
	});

	it('works without access to browser storage', () => {
		vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
		expect(storage.readDiscussionDraft('Morgan')).toBeNull();
		storage.saveDiscussionDraft('Morgan', filled);
		expect(storage.readDiscussionDraft('Morgan')).toEqual(filled);
	});
});
