// @vitest-environment node
import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createManagedStore } from '../managed/store.js';
import { managedDatabase } from './fixtures/managed-d1';

const start = new Date('2026-12-04T04:00:00Z').getTime();
const minute = 60_000;
const password = 'ghu_session_access';
const refreshToken = 'ghr_session_refresh';
const forum = { repositoryId: 81, nodeId: 'R_kgDOABC123', installationId: 17, owner: 'ExampleOrg', repo: 'Public-Project' };
const flow = { verifier: 'v'.repeat(43), returnTo: '/setup?installation_id=17', intent: 'setup', installationId: 17 };
const appConfig = { GITHUB_CLIENT_ID: 'Iv_example_app', GITHUB_CLIENT_SECRET: 'example-proxy-secret',
	GITHUB_APP_SLUG: 'example-forum', GITHUB_WEBHOOK_SECRET: 'github-hook-secret' };

const tokens = (accessToken = password, refresh = refreshToken) => ({
	accessToken, refreshToken: refresh, accessExpiresAt: Date.now() + 30 * minute, refreshExpiresAt: Date.now() + 60 * minute
});

describe('managed GitHub App storage', () => {
	let db: DatabaseSync;
	let store: ReturnType<typeof createManagedStore>;
	let env: Parameters<typeof createManagedStore>[0];
	let originalKey: string;

	beforeEach(() => {
		vi.setSystemTime(start);
		const database = managedDatabase();
		db = database.db;
		originalKey = randomBytes(32).toString('base64url');
		env = {
			DB: database.DB,
			SESSION_ENCRYPTION_KEYS: JSON.stringify({ current: 'v1', keys: { v1: originalKey } })
		};
		store = createManagedStore(env);
	});

	afterEach(() => {
		db.close();
		vi.useRealTimers();
	});

	it('saves publisher credentials once and re-encrypts them when the active key rotates', async () => {
		await expect(store.getAppCredentials()).resolves.toBeNull();
		const secondApp = { ...appConfig, GITHUB_APP_SLUG: 'other-app' };
		const writes = await Promise.all([store.saveAppCredentials(appConfig), store.saveAppCredentials(secondApp)]);
		expect(writes.filter(Boolean)).toHaveLength(1);
		const winner = writes[0] ? appConfig : secondApp;
		await expect(store.getAppCredentials()).resolves.toEqual(winner);
		const record = JSON.stringify(db.prepare('SELECT * FROM managed_app_configuration').all());
		for (const value of Object.values(winner)) expect(record).not.toContain(value);
		const newKey = randomBytes(32).toString('base64url');
		const rotated = createManagedStore({ ...env, SESSION_ENCRYPTION_KEYS: JSON.stringify({ current: 'v2', keys: { v1: originalKey, v2: newKey } }) });
		await expect(rotated.getAppCredentials()).resolves.toEqual(winner);
		expect(db.prepare('SELECT sealed_credentials FROM managed_app_configuration').get()?.sealed_credentials).toMatch(/^v2\./);
		const newKeyOnly = createManagedStore({ ...env, SESSION_ENCRYPTION_KEYS: JSON.stringify({ current: 'v2', keys: { v2: newKey } }) });
		await expect(newKeyOnly.getAppCredentials()).resolves.toEqual(winner);
	});

	it('claims one publisher challenge until expiry and blocks further challenges after registration', async () => {
		const states = await Promise.all([store.createPublisherChallenge(), store.createPublisherChallenge()]);
		expect(states.filter(Boolean)).toHaveLength(1);
		const state = states.find((candidate) => candidate !== null)!;
		expect(JSON.stringify(db.prepare('SELECT * FROM managed_publisher_challenge').all())).not.toContain(state);
		const matches = await Promise.all([store.consumePublisherChallenge(state), store.consumePublisherChallenge(state)]);
		expect(matches.filter(Boolean)).toHaveLength(1);
		await expect(store.createPublisherChallenge()).resolves.toBeNull();
		vi.setSystemTime(start + 10 * minute);
		await expect(store.consumePublisherChallenge(state)).resolves.toBe(false);
		const next = await store.createPublisherChallenge();
		expect(next).toBeTruthy();
		await expect(store.saveAppCredentials(appConfig)).resolves.toBe(true);
		await expect(store.createPublisherChallenge()).resolves.toBeNull();
		await expect(store.consumePublisherChallenge(next!)).resolves.toBe(false);
	});

	it('ties a managed publisher challenge to its original Site user', async () => {
		const user = 'site-owner-identity';
		const challenge = (await store.createPublisherChallenge(user))!;
		expect(JSON.stringify(db.prepare('SELECT * FROM managed_publisher_challenge').all())).not.toContain(user);
		await expect(store.consumePublisherChallenge(challenge)).resolves.toBe(false);
		await expect(store.consumePublisherChallenge(challenge, 'unrelated-site-user')).resolves.toBe(false);
		await expect(store.consumePublisherChallenge(challenge, user)).resolves.toBe(true);
	});

	it('stores provided OAuth state as an encrypted one-use record', async () => {
		const state = randomBytes(32).toString('base64url');
		await expect(store.createOAuthState({ ...flow, state })).resolves.toBe(state);
		const stored = JSON.stringify(db.prepare('SELECT * FROM managed_oauth_states').all());
		expect(stored).not.toContain(state);
		expect(stored).not.toContain(flow.verifier);
		const result = await Promise.all([store.consumeOAuthState(state), store.consumeOAuthState(state)]);
		expect(result).toContainEqual(flow);
		expect(result).toContain(null);
	});

	it('expires authorization state and refuses external return paths', async () => {
		const state = await store.createOAuthState(flow);
		vi.setSystemTime(start + 10 * minute);
		await expect(store.consumeOAuthState(state)).resolves.toBeNull();
		await expect(store.consumeOAuthState('short')).resolves.toBeNull();
		for (const returnTo of ['https://unrelated.example', '//unrelated.example', '/\\unrelated.example', '/x/..//unrelated.example']) {
			await expect(store.createOAuthState({ ...flow, returnTo })).rejects.toThrow('Invalid post-authentication path.');
		}
		await store.cleanup();
		expect(db.prepare('SELECT * FROM managed_oauth_states').all()).toHaveLength(0);
	});

	it('round-trips expiring credentials and removes revoked sessions', async () => {
		const session = { userId: 42, login: 'sailor', name: 'A Sailor', ...tokens() };
		const id = await store.createSession(session);
		const saved = JSON.stringify(db.prepare('SELECT * FROM managed_sessions').all());
		for (const secret of [id, password, refreshToken]) expect(saved).not.toContain(secret);
		await expect(store.getSession(id)).resolves.toMatchObject({ ...session, version: 0, expiresAt: session.refreshExpiresAt });
		await store.deleteSession(id);
		await expect(store.getSession(id)).resolves.toBeNull();
		await expect(store.getSession('invalid')).resolves.toBeNull();
	});

	it('authenticates encrypted data against its own session record', async () => {
		const first = await store.createSession({ userId: 1, login: 'first', ...tokens() });
		await store.createSession({ userId: 2, login: 'second', ...tokens('other-access', 'other-refresh') });
		db.prepare(`UPDATE managed_sessions SET sealed_tokens = (SELECT sealed_tokens FROM managed_sessions WHERE user_id = 2)
			WHERE user_id = 1`).run();
		await expect(store.getSession(first)).rejects.toThrow();
	});

	it('rotates encryption keys and atomically refreshes each session version once', async () => {
		const id = await store.createSession({ userId: 59, login: 'sailor', ...tokens() });
		const rotated = createManagedStore({ ...env, SESSION_ENCRYPTION_KEYS: JSON.stringify({ current: 'v2',
			keys: { v1: originalKey, v2: randomBytes(32).toString('base64url') } }) });
		await expect(rotated.getSession(id)).resolves.toMatchObject({ accessToken: password, version: 0 });
		const claims = await Promise.all([rotated.acquireRefresh(id, 0), rotated.acquireRefresh(id, 0)]);
		expect(claims.filter(Boolean)).toHaveLength(1);
		const lease = claims.find((claim) => claim !== null)!;
		const updated = tokens('new-access', 'new-refresh');
		await expect(rotated.finishRefresh(id, lease, updated)).resolves.toBe(true);
		await expect(rotated.finishRefresh(id, lease, tokens())).resolves.toBe(false);
		await expect(rotated.acquireRefresh(id, 0)).resolves.toBeNull();
		await expect(rotated.getSession(id)).resolves.toMatchObject({ ...updated, version: 1 });
		expect(db.prepare('SELECT sealed_tokens FROM managed_sessions').get()?.sealed_tokens).toMatch(/^v2\./);
	});

	it('ignores stale refresh owners and expires only old session records during cleanup', async () => {
		const expired = await store.createSession({ userId: 1, login: 'sailor', ...tokens() });
		const first = (await store.acquireRefresh(expired, 0))!;
		vi.setSystemTime(start + 2 * minute);
		const second = (await store.acquireRefresh(expired, 0))!;
		await store.releaseRefresh(expired, first);
		await expect(store.acquireRefresh(expired, 0)).resolves.toBeNull();
		await expect(store.finishRefresh(expired, first, tokens())).resolves.toBe(false);
		await store.releaseRefresh(expired, second);
		expect(await store.acquireRefresh(expired, 0)).toBeTruthy();
		vi.setSystemTime(start + 60 * minute);
		const active = await store.createSession({ userId: 2, login: 'new-sailor', ...tokens() });
		await store.cleanup();
		await expect(store.getSession(expired)).resolves.toBeNull();
		await expect(store.getSession(active)).resolves.toMatchObject({ login: 'new-sailor' });
		expect(db.prepare('SELECT * FROM managed_sessions').all()).toHaveLength(1);
	});

	it('matches names case-insensitively and refuses to bind a slug to a different repository', async () => {
		await expect(store.putForum(forum)).resolves.toEqual({ ...forum, updatedAt: start });
		await expect(store.getForum('exampleorg', 'public-project')).resolves.toMatchObject(forum);
		await expect(store.putForum({ ...forum, repositoryId: 82 })).resolves.toBeNull();
		await expect(store.putForum({ ...forum, repositoryId: 82, repo: 'Other-Name' })).resolves.toBeNull();
		await expect(store.putForum({ ...forum, nodeId: 'R_unrelated' })).resolves.toBeNull();
		const renamed = { ...forum, repo: 'New-Name' };
		await expect(store.putForum(renamed)).resolves.toMatchObject(renamed);
		await expect(store.getForum(forum.owner, forum.repo)).resolves.toBeNull();
		await expect(store.getForumById(forum.repositoryId)).resolves.toMatchObject(renamed);
	});

	it('hides removed repositories and permanently uninstalled forums until a verified new installation', async () => {
		await store.putForum(forum);
		await store.disableRepository(forum.installationId, forum.repositoryId);
		await expect(store.getForumById(forum.repositoryId)).resolves.toBeNull();
		await expect(store.putForum(forum)).resolves.toBeNull();
		await store.enableRepository(forum.installationId, forum.repositoryId);
		await expect(store.getForumById(forum.repositoryId)).resolves.toMatchObject(forum);
		await store.suspendInstallation(forum.installationId);
		await expect(store.getForum(forum.owner, forum.repo)).resolves.toBeNull();
		await store.resumeInstallation(forum.installationId);
		await expect(store.getForum(forum.owner, forum.repo)).resolves.toMatchObject(forum);
		await store.disableInstallation(forum.installationId);
		await store.resumeInstallation(forum.installationId);
		await expect(store.getForum(forum.owner, forum.repo)).resolves.toBeNull();
		await expect(store.putForum(forum)).resolves.toBeNull();
		const reinstalled = { ...forum, installationId: 18 };
		await expect(store.putForum(reinstalled)).resolves.toMatchObject(reinstalled);
		await expect(store.getForumById(forum.repositoryId)).resolves.toMatchObject(reinstalled);
	});
});
