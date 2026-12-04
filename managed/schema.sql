CREATE TABLE IF NOT EXISTS managed_app_configuration (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	sealed_credentials TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS managed_publisher_challenge (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	key_hash TEXT NOT NULL,
	site_user_hash TEXT,
	expires_at INTEGER NOT NULL,
	consumed INTEGER NOT NULL CHECK (consumed IN (0, 1))
);

CREATE TABLE IF NOT EXISTS managed_oauth_states (
	key_hash TEXT PRIMARY KEY NOT NULL,
	sealed_data TEXT NOT NULL,
	expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS managed_oauth_expiry ON managed_oauth_states(expires_at);

CREATE TABLE IF NOT EXISTS managed_sessions (
	key_hash TEXT PRIMARY KEY NOT NULL,
	user_id INTEGER NOT NULL CHECK (user_id > 0),
	login TEXT NOT NULL,
	name TEXT,
	avatar_url TEXT,
	profile_url TEXT,
	sealed_tokens TEXT NOT NULL,
	access_expires_at INTEGER NOT NULL,
	refresh_expires_at INTEGER NOT NULL,
	expires_at INTEGER NOT NULL,
	version INTEGER NOT NULL DEFAULT 0,
	refresh_lease TEXT,
	refresh_lease_expires_at INTEGER
);

CREATE INDEX IF NOT EXISTS managed_session_expiry ON managed_sessions(expires_at);

CREATE TABLE IF NOT EXISTS managed_forums (
	repository_id INTEGER PRIMARY KEY CHECK (repository_id > 0),
	node_id TEXT NOT NULL UNIQUE,
	installation_id INTEGER NOT NULL CHECK (installation_id > 0),
	owner TEXT COLLATE NOCASE NOT NULL,
	repo TEXT COLLATE NOCASE NOT NULL,
	updated_at INTEGER NOT NULL,
	UNIQUE (owner, repo)
);

CREATE TABLE IF NOT EXISTS managed_disabled_installations (
	installation_id INTEGER PRIMARY KEY CHECK (installation_id > 0),
	permanent INTEGER NOT NULL CHECK (permanent IN (0, 1))
);

CREATE TABLE IF NOT EXISTS managed_disabled_repositories (
	installation_id INTEGER NOT NULL CHECK (installation_id > 0),
	repository_id INTEGER NOT NULL CHECK (repository_id > 0),
	PRIMARY KEY (installation_id, repository_id)
);
