# Read-only archive

For public GitHub repositories, an optional archive lets signed-out visitors browse and search discussions, including their comments and replies. The frontend reads a generated snapshot from GitHub's raw file CDN.

## Set up an archive

1. Enable Discussions in the public **source repository**. When the forum frontend and the discussions use separate repositories, install the archive workflow in the repository that owns the discussions.
2. Copy the [archive template's `.github` files](../templates/archive/.github/) into the source repository, using the same paths. Keep the export, navigation discovery, and publishing scripts together.
3. Push those files to the source repository's default branch. In **Actions**, open **Sync public discussion archive** and run it once. The workflow creates the `discussion-archive` branch using its built-in GitHub Actions token.
4. In the frontend configuration, enable archive reads and set the same branch. Rebuild and deploy the frontend.

```ts
archive: { enabled: true, dataBranch: 'discussion-archive' }
```

To use another name, set the source repository's `DISCUSSIONS_ARCHIVE_BRANCH` Actions variable before running the workflow, and set the same `archive.dataBranch` in the frontend configuration. Choose a new branch dedicated to generated snapshots. An existing compatible archive can be configured directly by its branch name.

The workflow discovers sections and topic order from the source repository's public Discussions board. For an organization board, optionally set the source repository's `DISCUSSIONS_BOARD_URL` Actions variable to `https://github.com/orgs/your-org/discussions`. The workflow checks that the organization board uses the configured source repository.

## Snapshot files

```
discussion-archive/
├── meta.json                    # topics, optional navigation, pinned discussions and archivedAt
└── posts/
    ├── index.json               # summaries used by the feeds and search
    ├── comment-index.json       # searchable plain text for comments and replies
    └── <number>/content.json    # one full discussion
```

Every snapshot contains GitHub-rendered discussion, comment, and reply HTML. Signed-in users use the live GitHub API for discussions and posting. The browser can also use the archive to search comments and show older posts.

See [Data syncing](data-sync.md) for the update schedule and publishing workflow.
