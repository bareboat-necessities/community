# GitHub App sign-in

The forum on GitHub Pages uses a public GitHub App to publish discussions and replies under each visitor's GitHub account. The HTTPS exchange service keeps the app's client secret and exchanges GitHub's one-time code and PKCE verifier for the visitor's token.

## Register and install the GitHub App

Open the [prefilled organization registration form](https://github.com/organizations/bareboat-necessities/settings/apps/new?name=Bareboat%20Necessities%20Community%20Sign-In&url=https%3A%2F%2Fbareboat-necessities.github.io%2Fcommunity%2F&callback_urls%5B%5D=https%3A%2F%2Fbareboat-necessities.github.io%2Fcommunity%2Fauth%2Fcallback&public=true&webhook_active=false&discussions=write). Confirm these settings and create the app.

| Setting | Value |
| --- | --- |
| Homepage | `https://bareboat-necessities.github.io/community/` |
| User authorization callback | `https://bareboat-necessities.github.io/community/auth/callback` |
| Where can this GitHub App be installed? | Any account |
| Repository permissions | Discussions, read and write |
| Webhooks | Disabled |

In **Install App**, select the Bareboat Necessities organization, choose **Only select repositories**, and install on `lysmarine_gen`.

## Set up the HTTPS endpoint

In ChatGPT Sites, open **Bareboat Necessities Community Sign-In**, go to **Settings**, and set these runtime values.

| Key | Value |
| --- | --- |
| `GITHUB_CLIENT_ID` | The app's public Client ID |
| `GITHUB_CLIENT_SECRET` | A client secret generated on the GitHub App's General tab. Mark this as a secret. |
| `GITHUB_REDIRECT_URI` | `https://bareboat-necessities.github.io/community/auth/callback` |

Redeploy the endpoint to apply runtime changes. `GET /health` reports `ready: true` when all three runtime values are present and `attachmentsReady: true` when attachment storage is also available.

Set these GitHub Actions repository **variables** in `bareboat-necessities/community` and run **Deploy community site**.

| Variable | Value |
| --- | --- |
| `DISCUSSIONS_APP_CLIENT_ID` | The app's public Client ID |
| `DISCUSSIONS_OAUTH_PROXY_URL` | The endpoint's HTTPS URL including `/exchange` |

If the variables are unset, visitors can browse the archive and use the GitHub links to post. The GitHub API does not accept poll options when creating a discussion, so the Polls topic uses GitHub's poll composer.

## Enable attachment uploads

Bind a durable Cloudflare R2 bucket to the Worker as `BUCKET`. In Sites, set `"r2": "BUCKET"` in `.openai/hosting.json` to provision the binding. The forum enables uploads with the Bareboat Necessities managed endpoint. Other deployments can set `auth.oauth.attachmentUrl` in `forum.config.ts` to their HTTPS `/attachments` endpoint once it reports `attachmentsReady: true`.

The worker verifies each upload using the visitor's GitHub App user token. Attachment URLs are public so images and file links work in both the forum and GitHub Discussions. The editor supports PNG, JPEG, GIF, WebP, PDF, ZIP, TXT, LOG, CSV, and GPX files up to 10 MiB each.

For a local build, set `VITE_GITHUB_APP_CLIENT_ID` and `VITE_GITHUB_OAUTH_PROXY_URL` to test values and use a matching local callback. Set `VITE_DISCUSSIONS_ATTACHMENT_URL` to exercise the upload control against a test endpoint. Use mocked GitHub and storage responses for automated tests.
