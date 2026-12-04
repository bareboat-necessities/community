# Managed GitHub App

One deployment can serve public Discussions repositories installed on different GitHub accounts. A repository administrator chooses an installed repository and opens its forum under `/f/{owner}/{repository}/`. Visitors sign in with GitHub to browse, post, or reply. GitHub decides which actions each visitor can take.

The managed service keeps GitHub access and refresh tokens encrypted in D1. The browser receives a secure session cookie. The server accepts a finite set of queries generated from the forum source and checks repository and thread ownership before using GitHub credentials. The service does not serve private repositories, attach files, or copy discussions into a public archive. People can use GitHub’s own attachment controls when needed.

## Build and host

```sh
npm ci
npm run check
npm run test:coverage
npm run build:managed
```

Deploy `dist/server/index.js` to a Cloudflare Workers-compatible host. Bind a D1 database as `DB` and apply `managed/schema.sql` as the initial migration. Set an HTTPS `PUBLIC_ORIGIN` for the exact hostname. Set `SOURCE_URL` to the corresponding public source revision. Call the Worker’s scheduled handler daily to prune expired records if your host supports cron. The OAuth callback also prunes expired records.

Set `SESSION_ENCRYPTION_KEYS` as a runtime secret using the object shape `{"current":"v1","keys":{"v1":"<base64url-encoded 32 bytes>"}}`. Generate the bytes with a cryptographically secure random generator. When rotating, add a new key and make it current. Retain old keys through the previous 30-day session window and verify the app credentials can still be opened before removing a key.

## Register the GitHub App

Register under the account or organization that will maintain the app. Set the following options in GitHub. [GitHub App registration](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app)

| Setting | Value |
| --- | --- |
| Homepage | The service’s `PUBLIC_ORIGIN` |
| Setup URL | `${PUBLIC_ORIGIN}/setup` |
| Authorization callback URL | `${PUBLIC_ORIGIN}/auth/callback` |
| Webhook URL | `${PUBLIC_ORIGIN}/github/webhook` |
| Repository permissions | **Discussions: Read and write** |
| Expire user authorization tokens | Enabled |
| Request user authorization during installation | Disabled. Repository admins sign in from the setup page. |
| Redirect on installation update | Enabled |
| Where can this GitHub App be installed? | **Any account** |

For manual registration, set only the GitHub-generated `GITHUB_CLIENT_SECRET` and the chosen `GITHUB_WEBHOOK_SECRET` as host secrets. Set `GITHUB_CLIENT_ID` and `GITHUB_APP_SLUG` as normal runtime values. The Worker uses GitHub App user tokens and does not require a GitHub App private key. It verifies the signature of installation and repository lifecycle webhook deliveries.

For one-time registration from the private hosting environment, set `GITHUB_PUBLISHER` to the owning organization and `PUBLISHER_BOOTSTRAP_KEY` to an independent random secret of at least 32 URL-safe characters. Open `/publisher`, enter the key, and approve the supplied registration on GitHub. The service verifies the organization returned by GitHub and stores the credentials encrypted. Remove the bootstrap key after registration, then publish the service for external users.

On an owner-private Sites deployment, you can set `PUBLISHER_USE_SITE_SIGN_IN=1` in place of the bootstrap key. The registration uses the identity injected by Sites and binds it to the one-time registration challenge. Remove that setting before making the service public. Keep the GitHub App integration secrets in server storage in both configurations.

## Verify before inviting other organizations

1. Install the app on a public test repository under a different account. Select only that repository and confirm the hosted setup lists it.
2. Sign in from its forum, create a discussion, reply to it, and check that GitHub attributes both to the signed-in account. Repeat from a second account with ordinary public access.
3. Confirm a non-admin cannot provision the repository, another repository’s thread cannot be addressed through the first forum, and GitHub removal of the selected repository disables its route.
4. Confirm `/health` reports `ready: true` and that the privacy and support pages are reachable before sharing the install link.

Marketplace is optional. Submit a free listing only after the installation and participation checks pass with real GitHub accounts. [Marketplace requirements](https://docs.github.com/en/apps/github-marketplace/creating-apps-for-github-marketplace/requirements-for-listing-an-app)
