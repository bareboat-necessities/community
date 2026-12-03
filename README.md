# Bareboat Necessities Community

[Open the forum](https://bareboat-necessities.github.io/community/)

The forum uses [Discussion Kit](https://github.com/NotReeceHarris/discussion-kit) to browse and search the existing [Bareboat Necessities GitHub Discussions](https://github.com/orgs/bareboat-necessities/discussions). Visitors can read the discussions without an account. With [GitHub App sign-in](oauth-proxy/README.md) configured, they can start discussions and post replies directly in the forum.

## How updates reach the site

The [source repository](https://github.com/bareboat-necessities/lysmarine_gen) owns both the original discussions and the read-only archive. Its [archive workflow](https://github.com/bareboat-necessities/lysmarine_gen/actions/workflows/discussion-archive.yml) refreshes the public `discussion-archive` branch when a discussion or comment changes and every six hours. The periodic run picks up reactions and missed events. You can also run the workflow manually from its Actions page.

The browser loads the public index and fetches a thread when opened. It shows the date of the last successful sync in the footer. Search covers discussion titles, opening posts, comments, and replies. The navigation uses the GitHub sections recorded in the archive, with the section order in `forum.config.ts` available for older snapshots. GitHub's CDN can take a few minutes to reflect a new snapshot.

## Develop and deploy

Use Node.js 22 or later.

```sh
npm ci
npm run dev
npm run check
npm run test:coverage
BASE_PATH=/community npm run build
```

`forum.config.ts` contains the branding, source repository, and archive branch. Site changes on `main` are tested and deployed to GitHub Pages by `Deploy community site`. Discussion updates flow from the archive automatically without a new site deployment.

This site is based on [Discussion Kit](https://github.com/NotReeceHarris/discussion-kit/tree/1971c4352e490575811586718381779cc7c420dc), distributed under the [GNU GPL v3](LICENSE). The logo and dock photograph are served from the [Bareboat Necessities website](https://bareboat-necessities.github.io/).
