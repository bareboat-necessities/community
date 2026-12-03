import { clearCache, setCacheScope } from '$lib/cache';
import { forumConfig } from '$lib/config';
import type { Viewer } from './types';

const CALLBACK_PATH = '/auth/callback';

interface OAuthFlow {
	state: string;
	codeVerifier: string;
	redirectUri: string;
	returnPath: string;
}

type AuthMethod = 'oauth' | 'pat';

function storageKey(item: string): string {
	const { owner, name } = forumConfig.repo;
	return `discussion-kit:${owner}/${name}:${item}`;
}

function base64Url(bytes: Uint8Array): string {
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function forumReturnPath(target: string, callback: URL): string {
	const base = callback.pathname.slice(0, -CALLBACK_PATH.length);
	try {
		const url = new URL(target, callback.origin);
		const { pathname } = url;
		if (
			url.origin === callback.origin &&
			!pathname.startsWith('//') &&
			(pathname === base || pathname.startsWith(`${base}/`)) &&
			pathname.replace(/\/+$/, '') !== callback.pathname
		) {
			return `${pathname}${url.search}${url.hash}`;
		}
	} catch {
		// Malformed destinations fall back to the forum home.
	}
	return `${base}/`;
}

class Auth {
	token = $state<string | null>(null);
	viewer = $state<Viewer | null>(null);
	loading = $state(true);
	private request = 0;

	get signedIn() {
		return this.viewer !== null;
	}

	get oauthAvailable() {
		return Boolean(forumConfig.auth.oauth.clientId && forumConfig.auth.oauth.proxyUrl);
	}

	get canSignIn() {
		return this.oauthAvailable || forumConfig.auth.allowToken;
	}

	/** Restore only the sign-in method enabled for this forum and browser tab. */
	async init() {
		if (this.request !== 0) return;
		const request = ++this.request;
		const method = this.oauthAvailable ? 'oauth' : 'pat';
		const stored = this.canSignIn && sessionStorage.getItem(storageKey(`${method}-token`));
		try {
			if (stored) await this.setSession(stored, method, request);
		} catch {
			if (request === this.request) this.signOut();
		} finally {
			if (request === this.request) this.loading = false;
		}
	}

	async signInWithToken(token: string) {
		if (!forumConfig.auth.allowToken || this.oauthAvailable) {
			throw new Error('Personal access token sign-in is disabled.');
		}
		await this.setSession(token.trim(), 'pat', ++this.request);
	}

	async beginOAuth(redirectUri: string, returnTo = location.href) {
		if (!this.oauthAvailable) throw new Error('GitHub sign-in is unavailable.');
		const callback = new URL(redirectUri);
		if (
			callback.origin !== location.origin ||
			!callback.pathname.endsWith(CALLBACK_PATH) ||
			callback.href !== `${callback.origin}${callback.pathname}`
		) {
			throw new Error('The GitHub sign-in callback is invalid.');
		}

		const request = ++this.request;
		const state = base64Url(crypto.getRandomValues(new Uint8Array(32)));
		const codeVerifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
		const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
		if (request !== this.request) throw new Error('GitHub sign-in was interrupted.');
		const flow: OAuthFlow = {
			state,
			codeVerifier,
			redirectUri: callback.href,
			returnPath: forumReturnPath(returnTo, callback)
		};
		sessionStorage.setItem(storageKey('oauth-flow'), JSON.stringify(flow));

		const url = new URL('https://github.com/login/oauth/authorize');
		url.search = new URLSearchParams({
			client_id: forumConfig.auth.oauth.clientId,
			redirect_uri: callback.href,
			state,
			code_challenge: base64Url(new Uint8Array(digest)),
			code_challenge_method: 'S256'
		}).toString();
		location.assign(url.href);
	}

	/** Complete the one-time flow and return to the discussion that initiated it. */
	async completeOAuth(code: string | null, state: string | null): Promise<string> {
		const key = storageKey('oauth-flow');
		const stored = sessionStorage.getItem(key);
		sessionStorage.removeItem(key);
		if (!this.oauthAvailable) throw new Error('GitHub sign-in is unavailable.');
		if (!code || !state) throw new Error('GitHub sign-in was canceled or expired. Please try again.');

		let flow: OAuthFlow | null;
		try {
			flow = JSON.parse(stored ?? 'null') as OAuthFlow | null;
		} catch {
			throw new Error('GitHub sign-in state is invalid. Please try again.');
		}
		const callback = `${location.origin}${location.pathname}`;
		if (
			flow?.state !== state ||
			flow.redirectUri !== callback ||
			typeof flow.codeVerifier !== 'string' ||
			typeof flow.returnPath !== 'string'
		) {
			throw new Error('GitHub sign-in state is invalid. Please try again.');
		}

		const request = ++this.request;
		try {
			const res = await fetch(forumConfig.auth.oauth.proxyUrl, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					code,
					code_verifier: flow.codeVerifier,
					redirect_uri: callback
				})
			});
			if (!res.ok) throw new Error('GitHub sign-in could not be completed. Please try again.');
			const data = (await res.json()) as { access_token?: string };
			if (!data.access_token) throw new Error('GitHub returned no access token. Please try again.');
			await this.setSession(data.access_token, 'oauth', request);
			return forumReturnPath(flow.returnPath, new URL(callback));
		} finally {
			if (request === this.request) this.loading = false;
		}
	}

	signOut() {
		this.request += 1;
		this.token = null;
		this.viewer = null;
		this.loading = false;
		sessionStorage.removeItem(storageKey('oauth-token'));
		sessionStorage.removeItem(storageKey('pat-token'));
		sessionStorage.removeItem(storageKey('oauth-flow'));
		clearCache();
		setCacheScope(null);
	}

	private async setSession(token: string, method: AuthMethod, request: number) {
		if (request !== this.request) throw new Error('GitHub sign-in was interrupted.');
		if (!token) throw new Error('An access token is required.');
		const res = await fetch('https://api.github.com/graphql', {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${token}`,
				'Content-Type': 'application/json'
			},
			body: JSON.stringify({ query: '{ viewer { login name avatarUrl url } }' })
		});
		if (!res.ok) throw new Error(`GitHub rejected the session (${res.status}).`);
		const json = await res.json();
		if (json.errors?.length) throw new Error(json.errors[0].message);
		const viewer = json.data?.viewer as Viewer | undefined;
		if (!viewer?.login) throw new Error('GitHub returned no account.');
		if (request !== this.request) throw new Error('GitHub sign-in was interrupted.');

		sessionStorage.setItem(storageKey(`${method}-token`), token);
		this.token = token;
		this.viewer = viewer;
		this.loading = false;
		setCacheScope(viewer.login);
	}
}

export const auth = new Auth();
