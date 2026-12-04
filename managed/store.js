const stateLifetime = 10 * 60 * 1000;
const sessionLifetime = 30 * 24 * 60 * 60 * 1000;
const refreshLeaseLifetime = 90 * 1000;
const opaquePattern = /^[a-zA-Z0-9_-]{43}$/;
const keyIdPattern = /^[a-zA-Z0-9_-]{1,32}$/;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** @typedef {string | number | null} SqlValue */
/** @typedef {{ bind: (...params: SqlValue[]) => Statement, first: <T>() => Promise<T | null>, run: () => Promise<unknown> }} Statement */
/** @typedef {{ prepare: (sql: string) => Statement }} Database */
/** @typedef {{ DB: Database, SESSION_ENCRYPTION_KEYS: string }} Environment */
/** @typedef {{ verifier: string, returnTo: string, intent: string, installationId?: number }} OAuthState */
/** @typedef {{ accessToken: string, refreshToken: string, accessExpiresAt: number, refreshExpiresAt: number }} Tokens */
/** @typedef {Tokens & { userId: number, login: string, name?: string | null, avatarUrl?: string | null, url?: string | null }} NewSession */
/** @typedef {{ user_id: number, login: string, name: string | null, avatar_url: string | null, profile_url: string | null, sealed_tokens: string, access_expires_at: number, refresh_expires_at: number, expires_at: number, version: number }} SessionRow */
/** @typedef {{ repositoryId: number, nodeId: string, installationId: number, owner: string, repo: string }} Forum */
/** @typedef {Forum & { updatedAt: number }} ForumRecord */
/** @typedef {{ GITHUB_CLIENT_ID: string, GITHUB_CLIENT_SECRET: string, GITHUB_APP_SLUG: string, GITHUB_WEBHOOK_SECRET: string }} AppCredentials */

const forumFields = `repository_id AS repositoryId, node_id AS nodeId, installation_id AS installationId,
	owner, repo, updated_at AS updatedAt`;
const availableForum = `NOT EXISTS (SELECT 1 FROM managed_disabled_installations
	WHERE installation_id = forums.installation_id)
	AND NOT EXISTS (SELECT 1 FROM managed_disabled_repositories
	WHERE installation_id = forums.installation_id AND repository_id = forums.repository_id)`;

/** @param {Uint8Array} bytes */
function encode(bytes) {
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** @param {string} value */
function decode(value) {
	return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (character) => character.charCodeAt(0));
}

function randomId() {
	return encode(crypto.getRandomValues(new Uint8Array(32)));
}

/** @param {string} value */
async function hash(value) {
	return encode(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
}

/** @param {string|undefined} siteUserId */
function publisherUserHash(siteUserId) {
	if (siteUserId === undefined) return null;
	if (typeof siteUserId !== 'string' || !siteUserId.trim() || siteUserId.length > 256) {
		throw new Error('Invalid Site user identifier.');
	}
	return hash(`publisher:${siteUserId}`);
}

/** @param {number} id */
function requireId(id) {
	if (!Number.isSafeInteger(id) || id < 1) throw new Error('Invalid GitHub identifier.');
}

/** @param {string} owner @param {string} repo */
function requireForumPath(owner, repo) {
	if (typeof owner !== 'string' || typeof repo !== 'string' || !/^[\da-zA-Z-]{1,39}$/.test(owner) ||
		!/^[\da-zA-Z_.-]{1,100}$/.test(repo) || repo === '.' || repo === '..') {
		throw new Error('Invalid GitHub repository path.');
	}
}

/** @param {string} value */
function requireLocalPath(value) {
	if (typeof value !== 'string' || value.length > 2048 || !value.startsWith('/') ||
		value.startsWith('//') || /[\\\x00-\x20\x7f]/.test(value)) {
		throw new Error('Invalid post-authentication path.');
	}
	const base = 'https://forum.invalid';
	const normalized = new URL(value, base);
	if (normalized.origin !== base || normalized.pathname.startsWith('//')) {
		throw new Error('Invalid post-authentication path.');
	}
	return `${normalized.pathname}${normalized.search}${normalized.hash}`;
}

/** @param {Tokens} tokens @param {number} now */
function requireTokens(tokens, now) {
	if (typeof tokens.accessToken !== 'string' || !tokens.accessToken || tokens.accessToken.length > 4096 ||
		typeof tokens.refreshToken !== 'string' || !tokens.refreshToken || tokens.refreshToken.length > 4096 ||
		!Number.isSafeInteger(tokens.accessExpiresAt) || !Number.isSafeInteger(tokens.refreshExpiresAt) ||
		tokens.accessExpiresAt <= now || tokens.refreshExpiresAt < tokens.accessExpiresAt) {
		throw new Error('Invalid expiring GitHub tokens.');
	}
	return { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken };
}

/** @param {AppCredentials} credentials */
function requireAppCredentials(credentials) {
	const { GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, GITHUB_APP_SLUG, GITHUB_WEBHOOK_SECRET } = credentials;
	const result = { GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, GITHUB_APP_SLUG, GITHUB_WEBHOOK_SECRET };
	if (Object.values(result).some((part) => typeof part !== 'string' || !part.trim() || part.length > 1024) ||
		!/^[a-z0-9][a-z0-9-]{0,99}$/.test(GITHUB_APP_SLUG)) throw new Error('Invalid GitHub App credentials.');
	return result;
}

/** @param {string} config */
function tokenCipher(config) {
	/** @type {{ current: string, keys: Record<string, string> }} */
	let keyRing;
	try {
		keyRing = JSON.parse(config);
	} catch {
		throw new Error('Configure a session encryption key.');
	}
	if (!keyRing || typeof keyRing.current !== 'string' || !keyIdPattern.test(keyRing.current) ||
		!keyRing.keys || !Object.hasOwn(keyRing.keys, keyRing.current)) {
		throw new Error('Configure a session encryption key.');
	}
	const { current, keys } = keyRing;
	/** @type {Map<string, Promise<CryptoKey>>} */
	const imported = new Map();

	/** @param {string} id */
	function key(id) {
		const cached = imported.get(id);
		if (cached) return cached;
		const material = Object.hasOwn(keys, id) ? keys[id] : null;
		if (typeof material !== 'string' || !opaquePattern.test(material)) {
			throw new Error('Session encryption key is unavailable.');
		}
		const bytes = decode(material);
		if (bytes.byteLength !== 32 || encode(bytes) !== material) {
			throw new Error('Session encryption key is invalid.');
		}
		const pending = crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
		imported.set(id, pending);
		return pending;
	}

	return {
		current,
		/** @param {string} context @param {unknown} data */
		async seal(context, data) {
			const iv = crypto.getRandomValues(new Uint8Array(12));
			const cipher = await crypto.subtle.encrypt(
				{ name: 'AES-GCM', iv, additionalData: encoder.encode(`${current}:${context}`) },
				await key(current), encoder.encode(JSON.stringify(data))
			);
			return `${current}.${encode(iv)}.${encode(new Uint8Array(cipher))}`;
		},
		/** @template T @param {string} context @param {string} sealed @returns {Promise<T>} */
		async open(context, sealed) {
			const [id, nonce, cipher] = sealed.split('.');
			const plaintext = await crypto.subtle.decrypt(
				{ name: 'AES-GCM', iv: decode(nonce), additionalData: encoder.encode(`${id}:${context}`) },
				await key(id), decode(cipher)
			);
			return JSON.parse(decoder.decode(plaintext));
		}
	};
}

/** @param {Environment} env */
export function createManagedStore(env) {
	const { DB } = env;
	const cipher = tokenCipher(env.SESSION_ENCRYPTION_KEYS);

	return {
		/** @returns {Promise<AppCredentials | null>} */
		async getAppCredentials() {
			const row = /** @type {{ sealed_credentials: string } | null} */ (
				await DB.prepare('SELECT sealed_credentials FROM managed_app_configuration WHERE id = 1').first()
			);
			if (!row) return null;
			const { sealed_credentials: encrypted } = row;
			const credentials = /** @type {AppCredentials} */ (await cipher.open('app:singleton', encrypted));
			if (!encrypted.startsWith(`${cipher.current}.`)) {
				const renewed = await cipher.seal('app:singleton', credentials);
				await DB.prepare('UPDATE managed_app_configuration SET sealed_credentials = ? WHERE id = 1 AND sealed_credentials = ?')
					.bind(renewed, encrypted).run();
			}
			return credentials;
		},

		/** @param {AppCredentials} credentials */
		async saveAppCredentials(credentials) {
			const sealed = await cipher.seal('app:singleton', requireAppCredentials(credentials));
			const saved = await DB.prepare(`INSERT INTO managed_app_configuration VALUES (1, ?)
				ON CONFLICT(id) DO NOTHING RETURNING id`).bind(sealed).first();
			return saved !== null;
		},

		/** @param {string} [siteUserId] */
		async createPublisherChallenge(siteUserId) {
			const state = randomId();
			const key = await hash(state);
			const user = await publisherUserHash(siteUserId);
			const now = Date.now();
			const saved = await DB.prepare(`INSERT INTO managed_publisher_challenge (id, key_hash, site_user_hash, expires_at, consumed)
				SELECT 1, ?, ?, ?, 0 WHERE NOT EXISTS (SELECT 1 FROM managed_app_configuration WHERE id = 1)
				ON CONFLICT(id) DO UPDATE SET key_hash = excluded.key_hash, site_user_hash = excluded.site_user_hash,
					expires_at = excluded.expires_at, consumed = 0
				WHERE managed_publisher_challenge.expires_at <= ? RETURNING id`)
				.bind(key, user, now + stateLifetime, now).first();
			return saved ? state : null;
		},

		/** @param {string} state @param {string} [siteUserId] */
		async consumePublisherChallenge(state, siteUserId) {
			if (!opaquePattern.test(state)) return false;
			const consumed = await DB.prepare(`UPDATE managed_publisher_challenge SET consumed = 1
				WHERE id = 1 AND key_hash = ? AND site_user_hash IS ? AND expires_at > ? AND consumed = 0
				AND NOT EXISTS (SELECT 1 FROM managed_app_configuration WHERE id = 1) RETURNING id`)
				.bind(await hash(state), await publisherUserHash(siteUserId), Date.now()).first();
			return consumed !== null;
		},

		/** @param {OAuthState & { state?: string }} input */
		async createOAuthState(input) {
			const { state = randomId(), verifier, installationId, intent } = input;
			if (!opaquePattern.test(state) || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) ||
				typeof intent !== 'string' || !/^[a-zA-Z0-9_-]{1,32}$/.test(intent)) {
				throw new Error('Invalid OAuth state.');
			}
			if (installationId !== undefined) requireId(installationId);
			const returnTo = requireLocalPath(input.returnTo);
			const key = await hash(state);
			const data = await cipher.seal(`oauth:${key}`, { verifier, returnTo, intent, installationId });
			await DB.prepare('INSERT INTO managed_oauth_states VALUES (?, ?, ?)')
				.bind(key, data, Date.now() + stateLifetime).run();
			return state;
		},

		/** @param {string} state @returns {Promise<OAuthState | null>} */
		async consumeOAuthState(state) {
			if (!opaquePattern.test(state)) return null;
			const key = await hash(state);
			const row = await DB.prepare(`DELETE FROM managed_oauth_states
				WHERE key_hash = ? AND expires_at > ? RETURNING sealed_data`)
				.bind(key, Date.now()).first();
			const consumed = /** @type {{ sealed_data: string } | null} */ (row);
			return consumed && cipher.open(`oauth:${key}`, consumed.sealed_data);
		},

		/** @param {NewSession} session */
		async createSession(session) {
			const { userId, login, name = null, avatarUrl = null, url = null, accessExpiresAt, refreshExpiresAt } = session;
			requireId(userId);
			if (typeof login !== 'string' || !/^[\da-zA-Z_-]{1,100}$/.test(login)) throw new Error('Invalid GitHub login.');
			const now = Date.now();
			const tokens = requireTokens(session, now);
			const id = randomId();
			const key = await hash(id);
			const sealed = await cipher.seal(`session:${key}`, tokens);
			const expiresAt = Math.min(now + sessionLifetime, refreshExpiresAt);
			await DB.prepare(`INSERT INTO managed_sessions
				(key_hash, user_id, login, name, avatar_url, profile_url, sealed_tokens, access_expires_at, refresh_expires_at, expires_at)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
				.bind(key, userId, login, name, avatarUrl, url, sealed, accessExpiresAt, refreshExpiresAt, expiresAt).run();
			return id;
		},

		/** @param {string} id */
		async getSession(id) {
			if (!opaquePattern.test(id)) return null;
			const key = await hash(id);
			const result = await DB.prepare('SELECT * FROM managed_sessions WHERE key_hash = ? AND expires_at > ?')
				.bind(key, Date.now()).first();
			const row = /** @type {SessionRow | null} */ (result);
			if (!row) return null;
			const tokens = /** @type {{ accessToken: string, refreshToken: string }} */ (
				await cipher.open(`session:${key}`, row.sealed_tokens)
			);
			return {
				...tokens, userId: row.user_id, login: row.login, name: row.name, avatarUrl: row.avatar_url, url: row.profile_url,
				accessExpiresAt: row.access_expires_at, refreshExpiresAt: row.refresh_expires_at, expiresAt: row.expires_at,
				version: row.version
			};
		},

		/** @param {string} id @param {number} expectedVersion */
		async acquireRefresh(id, expectedVersion) {
			if (!opaquePattern.test(id)) return null;
			const key = await hash(id);
			const now = Date.now();
			const lease = randomId();
			const claimed = await DB.prepare(`UPDATE managed_sessions SET refresh_lease = ?, refresh_lease_expires_at = ?
				WHERE key_hash = ? AND version = ? AND expires_at > ?
				AND (refresh_lease_expires_at IS NULL OR refresh_lease_expires_at <= ?) RETURNING version`)
				.bind(lease, now + refreshLeaseLifetime, key, expectedVersion, now, now).first();
			return claimed ? lease : null;
		},

		/** @param {string} id @param {string} lease @param {Tokens} tokens */
		async finishRefresh(id, lease, tokens) {
			if (!opaquePattern.test(id) || !opaquePattern.test(lease)) return false;
			const data = requireTokens(tokens, Date.now());
			const key = await hash(id);
			const sealed = await cipher.seal(`session:${key}`, data);
			const now = Date.now();
			const updated = await DB.prepare(`UPDATE managed_sessions SET sealed_tokens = ?, access_expires_at = ?,
				refresh_expires_at = ?, expires_at = min(expires_at, ?), version = version + 1,
				refresh_lease = NULL, refresh_lease_expires_at = NULL
				WHERE key_hash = ? AND refresh_lease = ? AND refresh_lease_expires_at > ? AND expires_at > ?
				RETURNING version`)
				.bind(sealed, tokens.accessExpiresAt, tokens.refreshExpiresAt, tokens.refreshExpiresAt, key, lease, now, now).first();
			return updated !== null;
		},

		/** @param {string} id @param {string} lease */
		async releaseRefresh(id, lease) {
			if (!opaquePattern.test(id) || !opaquePattern.test(lease)) return;
			await DB.prepare(`UPDATE managed_sessions SET refresh_lease = NULL, refresh_lease_expires_at = NULL
				WHERE key_hash = ? AND refresh_lease = ?`).bind(await hash(id), lease).run();
		},

		/** @param {string} id */
		async deleteSession(id) {
			if (!opaquePattern.test(id)) return;
			await DB.prepare('DELETE FROM managed_sessions WHERE key_hash = ?').bind(await hash(id)).run();
		},

		/** Call after verifying the user's admin rights, app installation, and public GitHub repository. @param {Forum} forum */
		async putForum(forum) {
			const { repositoryId, nodeId, installationId, owner, repo } = forum;
			requireId(repositoryId);
			requireId(installationId);
			requireForumPath(owner, repo);
			if (typeof nodeId !== 'string' || !/^[a-zA-Z\d+/_=-]{1,512}$/.test(nodeId)) {
				throw new Error('Invalid GitHub repository node ID.');
			}
			const updatedAt = Date.now();
			// A stale signup cannot restore a disabled installation or bind a path owned by a different repository ID.
			const saved = await DB.prepare(`INSERT INTO managed_forums (repository_id, node_id, installation_id, owner, repo, updated_at)
				SELECT ?, ?, ?, ?, ?, ?
				WHERE NOT EXISTS (SELECT 1 FROM managed_disabled_installations WHERE installation_id = ?)
				AND NOT EXISTS (SELECT 1 FROM managed_disabled_repositories WHERE installation_id = ? AND repository_id = ?)
				AND NOT EXISTS (SELECT 1 FROM managed_forums WHERE (owner = ? AND repo = ? OR node_id = ?) AND repository_id <> ?)
				ON CONFLICT(repository_id) DO UPDATE SET installation_id = excluded.installation_id,
					owner = excluded.owner, repo = excluded.repo, updated_at = excluded.updated_at
				WHERE managed_forums.node_id = excluded.node_id
				RETURNING ${forumFields}`)
				.bind(repositoryId, nodeId, installationId, owner, repo, updatedAt, installationId, installationId, repositoryId, owner, repo, nodeId, repositoryId)
				.first();
			return /** @type {ForumRecord | null} */ (saved);
		},

		/** @param {string} owner @param {string} repo */
		async getForum(owner, repo) {
			requireForumPath(owner, repo);
			return /** @type {ForumRecord | null} */ (await DB.prepare(`SELECT ${forumFields} FROM managed_forums AS forums
				WHERE owner = ? AND repo = ? AND ${availableForum}`).bind(owner, repo).first());
		},

		/** @param {number} repositoryId */
		async getForumById(repositoryId) {
			requireId(repositoryId);
			return /** @type {ForumRecord | null} */ (await DB.prepare(`SELECT ${forumFields} FROM managed_forums AS forums
				WHERE repository_id = ? AND ${availableForum}`).bind(repositoryId).first());
		},

		/** @param {number} installationId */
		async disableInstallation(installationId) {
			requireId(installationId);
			await DB.prepare(`INSERT INTO managed_disabled_installations VALUES (?, 1)
				ON CONFLICT(installation_id) DO UPDATE SET permanent = 1`).bind(installationId).run();
		},

		/** @param {number} installationId */
		async suspendInstallation(installationId) {
			requireId(installationId);
			await DB.prepare('INSERT INTO managed_disabled_installations VALUES (?, 0) ON CONFLICT DO NOTHING')
				.bind(installationId).run();
		},

		/** @param {number} installationId */
		async resumeInstallation(installationId) {
			requireId(installationId);
			await DB.prepare('DELETE FROM managed_disabled_installations WHERE installation_id = ? AND permanent = 0')
				.bind(installationId).run();
		},

		/** @param {number} installationId @param {number} repositoryId */
		async disableRepository(installationId, repositoryId) {
			requireId(installationId);
			requireId(repositoryId);
			await DB.prepare('INSERT INTO managed_disabled_repositories VALUES (?, ?) ON CONFLICT DO NOTHING')
				.bind(installationId, repositoryId).run();
		},

		/** @param {number} installationId @param {number} repositoryId */
		async enableRepository(installationId, repositoryId) {
			requireId(installationId);
			requireId(repositoryId);
			await DB.prepare('DELETE FROM managed_disabled_repositories WHERE installation_id = ? AND repository_id = ?')
				.bind(installationId, repositoryId).run();
		},

		async cleanup() {
			const now = Date.now();
			await DB.prepare('DELETE FROM managed_oauth_states WHERE expires_at <= ?').bind(now).run();
			await DB.prepare('DELETE FROM managed_sessions WHERE expires_at <= ?').bind(now).run();
		}
	};
}
