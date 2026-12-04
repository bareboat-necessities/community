# Discussion Kit

Discussion Kit is a reusable forum for an existing GitHub Discussions repository. It serves a static front end and uses GitHub for discussions, comments, and permissions. A forum can be deployed in the Discussions repository or in a separate repository under any GitHub account or organization.

Start with a tagged release and follow the deployment checklist for a repository or organization forum. [Releases](https://github.com/bareboat-necessities/community/releases) · [Self-hosting guide](docs/self-hosting.md)

## Set up a forum

1. Fork or copy this repository. Check out a release tag to start from a reproducible version. Enable **Discussions** on the repository whose discussions you want to show. [GitHub Discussions setup](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/enabling-or-disabling-github-discussions-for-a-repository)
2. Update [`forum.config.ts`](forum.config.ts) for your project. The app uses `repo.owner` and `repo.name` when configured, then fills missing values from `DISCUSSIONS_REPOSITORY`, then from the repository that builds the site in GitHub Actions.
3. Use Node.js 24 to install dependencies and start the app. If the config leaves the Discussions repository unset, pass its name as shown below.

   ```sh
   npm ci
   VITE_DISCUSSIONS_REPOSITORY=your-org/your-project npm run dev
   ```

4. Choose how visitors sign in. The starter accepts a fine-grained personal access token for the Discussions repository. Set up a GitHub App to give visitors a **Sign in with GitHub** flow. [GitHub App and OAuth proxy setup](oauth-proxy/README.md)
5. To let anyone browse without signing in, install the optional archive workflow in the public Discussions repository and set `archive: { enabled: true, dataBranch: 'discussion-archive' }` in your forum configuration. [Public archive setup](docs/archive.md)

## Branding and discussion settings

Keep your settings in `forum.config.ts` or create a TypeScript deployment profile and select it with `FORUM_CONFIG`. Both use `defineForumConfig`, which provides type hints and makes omitted settings inherit defaults. [Configuration schema](src/lib/config/schema.ts) · [Example deployment profile](deployments/bareboat-necessities.ts)

```ts
import { defineForumConfig } from './src/lib/config/schema';

export default defineForumConfig({
	site: { name: 'Your Project Community', description: 'Ask questions and share ideas.' },
	repo: { owner: 'your-org', name: 'your-project' }
});
```

| Setting | What it controls |
| --- | --- |
| `site.name`, `site.headerName`, `site.description` | Page titles, header label, and home page description. `headerName` falls back to `name`. |
| `site.homeUrl`, `site.footer`, `site.sourceUrl` | Project home link, footer label, and site source link. The source link defaults to the deployment repository in GitHub Actions. |
| `site.logoUrl`, `site.heroImageUrl`, `theme` | Header logo and browser icon, home page background image, and light or dark colors. Use absolute web URLs for images. |
| `nav` | Links in the header. |
| `repo.owner`, `repo.name`, `repo.discussionBoardUrl` | The Discussions repository and an optional separate board for **Browse on GitHub**. Discussion links still use the Discussions repository. |
| `content.topics` | Optional visibility and posting rules. Topic names and section membership come from the Discussions source. `githubOnly` can send a topic directly to GitHub's editor. |
| `auth`, `archive` | Sign-in methods, optional attachment endpoint, and public snapshot settings. |

The Pages build reads section names, topic order, and membership from the source repository's public GitHub Discussions board. It also recognizes a configured GitHub organization board when it belongs to the source repository. The build writes `discussion-navigation.json` and the Pages workflow refreshes it on a six-hour schedule. Python 3 is used to read the board. The optional archive can publish fresher navigation; when GitHub does not make grouping available, the forum still shows its topics without sections. [Archive setup](docs/archive.md)

## Deploy to GitHub Pages

If you forked the repository, enable workflows in its **Actions** tab. In the deployment repository, open **Settings → Pages** and set the publishing source to **GitHub Actions**. The included workflow checks types, runs tests, and publishes the static site from the repository's default branch. You can also run **Deploy community site** manually. [Actions in forks](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflows-in-forked-repositories) · [GitHub Pages publishing setup](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

Set optional repository variables in **Settings → Secrets and variables → Actions → Variables**. Rebuild the site after changing them. [GitHub Actions variables](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-variables)

| Repository variable | Value |
| --- | --- |
| `DISCUSSIONS_REPOSITORY` | Source in `owner/repository` form, such as `your-org/your-project`. The build passes it as `VITE_DISCUSSIONS_REPOSITORY`. |
| `FORUM_CONFIG` | Path to a TypeScript profile relative to the deployment repository, such as `deployments/project-forum.ts`. Omit to use `forum.config.ts`. |
| `PAGES_BASE_PATH` | Override for the public URL path. Project sites default to `/repository`, and `owner.github.io` repositories default to `/`. Set `/` for a custom domain that serves the forum at its root. |
| `DISCUSSIONS_APP_CLIENT_ID` | GitHub App client ID for browser sign-in. |
| `DISCUSSIONS_OAUTH_PROXY_URL` | Token exchange endpoint for the GitHub App. |
| `DISCUSSIONS_ATTACHMENT_URL` | Optional attachment upload endpoint. |

The OAuth and attachment variables provide defaults for any selected profile. Explicit `auth.oauth` settings in the profile take precedence. Put the GitHub App client secret on the OAuth proxy only. The built site and any Vite variables prefixed with `VITE_` are public. [OAuth and attachment configuration](oauth-proxy/README.md)

## Develop

```sh
npm ci
npm run check
npm run test:coverage
VITE_DISCUSSIONS_REPOSITORY=your-org/your-project npm run build
```

Set `FORUM_CONFIG` to select a profile locally. Set `BASE_PATH` when testing a deployment under a subpath, and use the same `BASE_PATH` when running `npm run preview`. The static build is written to `build/`. [Architecture and feature documentation](docs/README.md)

## License

Based on [Discussion Kit by Reece Harris](https://github.com/NotReeceHarris/discussion-kit/tree/1971c4352e490575811586718381779cc7c420dc), distributed under the [GNU GPL v3](LICENSE). See the [modification notice](MODIFICATIONS.md) and [release guide](docs/releases.md) for source and distribution details.
