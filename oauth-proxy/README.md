# GitHub App sign-in

A GitHub App lets visitors act under their own GitHub accounts. The forum runs in the browser, and this HTTPS worker exchanges GitHub's authorization code and PKCE verifier for a user access token. Keep the app's client secret in the worker's secret storage.

## Register and install the GitHub App

Create a GitHub App under the account or organization that will manage it. Use these settings with the URL of your deployed forum. The examples show a deployment from `example-org/project-forum` serving discussions from `example-org/project`. The two repositories can be the same. [GitHub App registration](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app)

| GitHub App setting | Example or requirement |
| --- | --- |
| Homepage URL | `https://example-org.github.io/project-forum/` |
| Callback URL | `https://example-org.github.io/project-forum/auth/callback` |
| Webhooks | Disabled |
| Repository permissions | **Discussions**, read and write |
| Installation availability | Use **Any account** if the app must be installed outside the account or organization that owns it. |

For a custom domain that serves the forum at its root, the callback is `https://forum.example/auth/callback`. Include the site base path when the forum is served from a subdirectory. Add the exact callback in GitHub's app settings and in the worker. [About callback URLs](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/about-the-user-authorization-callback-url)

In **Install App**, select the account or organization that owns the repository whose Discussions you want to use. Choose **Only select repositories** and select that repository.

## Deploy the exchange worker

Deploy [worker.js](worker.js) to a Workers-compatible HTTPS host. For Cloudflare Workers, set a unique `name` in [wrangler.toml](wrangler.toml), configure the public runtime variables in `[vars]`, and run `npx wrangler deploy` from `oauth-proxy/`. Add the secret with `npx wrangler secret put GITHUB_CLIENT_SECRET`. You can also set variables and secrets in your hosting dashboard. [Cloudflare Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

| Worker setting | Value |
| --- | --- |
| `GITHUB_CLIENT_ID` | The GitHub App's public Client ID. |
| `GITHUB_CLIENT_SECRET` | A client secret generated on the GitHub App's **General** page. |
| `GITHUB_REDIRECT_URI` | The exact registered callback URL on the deployed forum. |

Check the deployed worker's `GET /health` endpoint. It reports `ready: true` when the required values are present. It also reports `attachmentsReady: true` when the worker has an attachment bucket.

The worker endpoint can live on a separate domain. `GITHUB_REDIRECT_URI` always points to the forum. The worker allows browser requests from the callback URL's origin and checks the full callback URL during exchange. Configure a separate worker instance for each forum callback.

## Connect the forum deployment

Set the following **Actions repository variables** in the repository that serves the forum, then run **Deploy community site**. For a local or non-Actions build, use the matching Vite environment variables.

| Actions variable | Build environment variable | Value |
| --- | --- | --- |
| `DISCUSSIONS_APP_CLIENT_ID` | `VITE_GITHUB_APP_CLIENT_ID` | The same public Client ID used by the worker. |
| `DISCUSSIONS_OAUTH_PROXY_URL` | `VITE_GITHUB_OAUTH_PROXY_URL` | The HTTPS worker URL with `/exchange`, such as `https://sign-in.example/exchange`. |
| `DISCUSSIONS_ATTACHMENT_URL` | `VITE_DISCUSSIONS_ATTACHMENT_URL` | Optional HTTPS upload URL with `/attachments`. |

For local OAuth testing, register a callback matching your development URL and configure a test worker with that callback. The forum's build variables are public.

## Enable attachment uploads

Bind a Cloudflare R2 bucket to the worker under the name `BUCKET`. On ChatGPT Sites, the equivalent binding is `"r2": "BUCKET"` in `.openai/hosting.json`. Once `/health` reports `attachmentsReady: true`, set the frontend attachment URL using the optional variable above or `auth.oauth.attachmentUrl` in the forum configuration. [Cloudflare R2 bindings](https://developers.cloudflare.com/r2/api/workers/workers-api-usage/)

The worker checks that each upload's GitHub App user token belongs to the configured app. Uploaded URLs are publicly readable so images and file links work in GitHub Discussions. The editor accepts PNG, JPEG, GIF, WebP, PDF, ZIP, TXT, LOG, CSV, and GPX files up to 10 MiB per file.
