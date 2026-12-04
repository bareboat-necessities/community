# Data syncing

In a repository with the [archive template](archive.md) installed, **Sync public discussion archive** exports a fresh snapshot of public GitHub Discussions. It runs on discussion or comment changes, on a six-hour schedule, and when dispatched manually.

The [export script](../templates/archive/.github/scripts/archive-discussions.mjs) reads the source repository named by GitHub Actions. It goes through all discussion, category, comment, and reply pages, skips minimized and deleted comments, and resets viewer-specific reactions for anonymous readers. It writes summaries, discussion bodies and the comment search index to an empty temporary directory. The workflow serializes runs so a later full export can recover an event that GitHub skipped or a run that failed.

The export reads topic names and IDs from GraphQL and discovers sections and topic order from the public GitHub Discussions board. It checks that the board's topics match the API categories before including navigation metadata. When the navigation is unavailable, the export still publishes the discussion data and topics.

The [publishing script](../templates/archive/.github/scripts/publish-discussion-archive.sh) creates the generated branch on its first run and replaces its previous snapshot on subsequent runs. Before replacing a branch tip, it checks the repository is public, requires an archive marker belonging to that repository, checks branch protection, and verifies that the tip has stayed the same since it was read. The repository's default branch is ineligible.

The branch needs to allow GitHub Actions to push its generated snapshots. If repository rules cover all branches, configure them for the dedicated archive branch. The output covers discussion data and comment search. Reputation files require a separate ledger publisher and branch.

## Freshness

| Change | When it appears |
| --- | --- |
| A discussion, comment, or reply is created, edited, or deleted | After its event-triggered sync and GitHub raw-file cache refresh |
| Sections or topic order change | After the next scheduled or manual sync and GitHub raw-file cache refresh |
| Reactions and upvotes | After the next scheduled or manual sync |
| Initial archive or a missed event | After a manual sync or the six-hour scheduled run |

Signed-in views read live discussion data. Signed-out visitors read the most recently published snapshot available from GitHub's CDN.
