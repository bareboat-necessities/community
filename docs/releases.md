# Releases and upstream contributions

The release tag identifies the complete corresponding source. GitHub includes source archives for that tag and preserves the lockfile, build configuration, workflows, and archive and worker templates. Keep the release tag and source available for as long as you distribute its built assets. [GitHub Releases](https://github.com/bareboat-necessities/community/releases) · [How GitHub packages release source](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases)

## Verify a release

From a fresh checkout at the release tag, use Node.js 24 and Python 3. Build once with the neutral default profile and a Discussions repository that has no project-specific configuration in this checkout.

```sh
npm ci
npm run check
npm run test:coverage
BASE_PATH=/example-forum VITE_DISCUSSIONS_REPOSITORY=vitejs/vite npm run build
git rev-parse HEAD
```

For an independent installation test, use the [second-organization checklist](self-hosting.md#verify-a-deployment-in-a-second-organization). Record which checks ran on a real installation and which ran on build fixtures.

## Publish a built deployment

Release notes should identify the source tag and commit and describe the deployment profile used for built assets. For a customized deployment, link to the exact public revision or source archive that contains the matching changes. Set `site.sourceUrl` to that source URL when distributing the site. Keep build and worker secrets in the host's secret storage. Publish the corresponding source, the [GPL v3 license](../LICENSE), and the [modification notice](../MODIFICATIONS.md) with distribution. [GNU GPL v3](https://www.gnu.org/licenses/gpl-3.0.en.html)

## Send changes to upstream Discussion Kit

Start each contribution from current upstream `main`. Use an upstream branch prefix such as `feature/` or `bug/` and run `npm run check` and `npm run test:coverage`. Upstream requires full coverage of the tested logic and uses Svelte 5 runes, TypeScript, and Tailwind design tokens. [Upstream contribution rules](https://github.com/NotReeceHarris/discussion-kit/blob/main/CONTRIBUTING.md)

Keep reviews focused. Start with neutral deployment configuration and tests. Propose discovery of section and topic order in a separate pull request. Submit independent UI behaviors, such as bulk-read confirmation and undo, as separate changes. Review compatibility with current upstream code before preparing each patch.
