# Self-host a forum

Each deployment serves one GitHub.com Discussions repository. For organization Discussions, use the repository configured as the organization's Discussions source. A GitHub App installation gives the app access to that repository. The static forum and its sign-in worker are separate deployments. [Organization Discussions setup](https://docs.github.com/en/organizations/managing-organization-settings/enabling-or-disabling-github-discussions-for-an-organization)

| Component | Where it runs |
| --- | --- |
| Discussions source | GitHub repository with Discussions enabled. It supplies the categories, threads, and user permissions. |
| Forum site | GitHub Pages from a deployment repository, which can also be the Discussions source. |
| Sign-in worker | A Workers-compatible HTTPS host. It exchanges GitHub authorization codes and holds the client secret. |
| Guest archive | Optional GitHub Actions workflow in the public Discussions source repository. |

## Deploy the forum

1. Choose a tag under [Releases](https://github.com/bareboat-necessities/community/releases). Clone the tagged source with `git clone --branch vX.Y.Z https://github.com/bareboat-necessities/community.git discussion-kit`, replacing `vX.Y.Z` with the chosen tag, or download its source archive. Use Node.js 24 and Python 3 for local builds. Enable Discussions on the source repository.
2. Set the source repository and branding in [`forum.config.ts`](../forum.config.ts). When the site is deployed separately, set `repo.owner` and `repo.name` or set the deployment repository's `DISCUSSIONS_REPOSITORY` Actions variable. The latter uses `owner/repository` format. For an organization board, set `repo.discussionBoardUrl` to its GitHub organization Discussions URL. [Configuration options](../README.md#branding-and-discussion-settings)
3. If you cloned the tag, create a branch with `git switch -c main` before committing the configuration. Push the source and configuration to the deployment repository's default branch. Enable Actions and choose **GitHub Actions** as the Pages publishing source. Use `PAGES_BASE_PATH` if the forum URL needs an explicit path. [Pages settings](../README.md#deploy-to-github-pages)
4. Register a GitHub App for this forum with the exact callback URL ending in `/auth/callback`. Grant **Discussions: Read and write** and install the app on the source repository. Obtain its Client ID and generate its client secret. The self-host sign-in flow uses that secret to obtain user tokens. A GitHub App private key is for authentication as the app, such as generating installation tokens. This flow acts as the signed-in user.
5. Set `GITHUB_CLIENT_ID`, `GITHUB_REDIRECT_URI`, and the `GITHUB_CLIENT_SECRET` secret on the worker. Set `DISCUSSIONS_APP_CLIENT_ID` and `DISCUSSIONS_OAUTH_PROXY_URL` as Actions variables on the deployment repository. Run **Deploy community site** again. [GitHub App and worker setup](../oauth-proxy/README.md)

Use one worker instance per forum callback. Keep secrets in the worker's secret storage. The Client ID and HTTPS exchange URL are public build inputs.

### Prefill the GitHub App registration

An organization owner can use GitHub's registration URL to prefill the GitHub App form. Change the example values and generate the URL with Node.js. Open it while signed in to GitHub and review the settings before creating the app. This example keeps installation within the owning organization. [GitHub registration parameters](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-using-url-parameters)

```sh
node --input-type=module <<'JS'
const owner = 'example-org';
const forum = new URL('https://example-org.github.io/project-forum/');
const registration = new URL(`https://github.com/organizations/${owner}/settings/apps/new`);
registration.search = new URLSearchParams({
  name: 'Example Project Forum',
  url: forum.href,
  'callback_urls[]': new URL('auth/callback', forum).href,
  discussions: 'write',
  webhook_active: 'false',
  request_oauth_on_install: 'false',
  public: 'false'
});
console.log(registration.href);
JS
```

## Enable guest browsing for a public source

The archive publishes topic and pin metadata, discussion summaries, discussion bodies, comments, replies, and a comment search index on a generated branch. These files can be downloaded anonymously. The workflow uses its own GitHub Actions token. It requests `discussions: read` to export the data and `contents: write` to update the branch. It checks source visibility before exporting and publishing. Use a dedicated generated branch where repository rules allow the workflow to replace the previous snapshot. [Archive format and setup](archive.md) · [Sync schedule and branch checks](data-sync.md)

For a Git checkout named `discussion-kit` next to your source checkout, copy the workflow and its scripts as a unit. Confirm replacements only when intentionally upgrading an existing archive. Review the copied files before committing them. When redistributing the archive tools, retain their [GPL v3 license](../LICENSE) and record the release tag they came from.

```sh
kit_dir="$PWD/discussion-kit"
source_dir="$PWD/your-discussions-repository"
mkdir -p "$source_dir/.github/scripts" "$source_dir/.github/workflows"
cp -i "$kit_dir"/templates/archive/.github/scripts/* "$source_dir/.github/scripts/"
cp -i "$kit_dir/templates/archive/.github/workflows/discussion-archive.yml" \
  "$source_dir/.github/workflows/discussion-archive.yml"
git -C "$source_dir" status --short
```

Run **Sync public discussion archive** once on the source repository. Set `archive.enabled` to `true` and confirm `archive.dataBranch` matches the archive workflow before deploying the site again. For an organization board hosted by the source repository, also set `DISCUSSIONS_BOARD_URL` on the source repository to refresh organization-specific navigation.

## Choose features for the repository's visibility

| Behavior | Public source | Private or internal source |
| --- | --- | --- |
| Live discussions | Sign in and use GitHub's repository permissions. | Sign in with a GitHub account that has access and install the app on that repository. |
| Signed-out browsing and comment search | Enable the optional public archive. | Keep the archive disabled. |
| Sections and category order | Best-effort discovery from the public GitHub board. The forum displays categories when section data is unavailable. | Categories are available through authenticated GitHub API calls. Public board discovery cannot retrieve private section information. |
| Optional uploads | The worker publishes attachment URLs that anyone with the link can open. | Leave the forum attachment endpoint unset to keep private files in a repository access-controlled upload flow. |

GitHub retains control over who can post in a category or moderate a thread. Pin and unpin actions open GitHub. Browser-local drafts and discussion tracking are stored on the deployment's origin. For a private source, the static site's visibility and the GitHub repository's permissions are separate settings.

## Verify a deployment in a second organization

Use an unrelated Discussions source you have permission to change, a test thread, and an account with ordinary contributor access.

1. Confirm the deployed forum links to the chosen source repository. Sign in through the exact production callback and confirm the displayed GitHub account.
2. Create a discussion in an allowed category and reply to it. Confirm the same discussion and reply appear on GitHub with the correct author and category. Verify the account can edit its own content and receives GitHub's permission error when attempting an action outside its role.
3. If the public archive is enabled, run the workflow, sign out, and verify the test discussion and its reply appear in guest search once GitHub's raw-file cache refreshes. Verify the displayed sections and topic order against the public GitHub board, or category navigation if the board omits sections.
4. Record the release tag and exact deployment commit, both repository names, callback host, workflow run, and test discussion URL. A successful build on a third-party public repository verifies configuration and public navigation. Sign-in and write verification requires an app installation on a repository you control.
