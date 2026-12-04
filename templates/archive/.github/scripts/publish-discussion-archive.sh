#!/usr/bin/env bash
set -euo pipefail

repository=${GITHUB_REPOSITORY:?Set GITHUB_REPOSITORY to owner/repo}
out_dir=${OUT_DIR:?Set OUT_DIR to the generated snapshot}
branch=${DISCUSSIONS_ARCHIVE_BRANCH:-discussion-archive}
target_ref="refs/heads/$branch"
marker="discussion-kit archive v1 ${repository,,}"

if [[ ! "$repository" =~ ^[a-zA-Z0-9-]+/[a-zA-Z0-9_.-]+$ ]]; then
  echo 'GITHUB_REPOSITORY must be an owner/repo pair.' >&2
  exit 1
fi
git check-ref-format "$target_ref"

repo_info=$(gh api "repos/$repository" --jq '[.visibility, .default_branch] | @tsv')
IFS=$'\t' read -r visibility default_branch <<< "$repo_info"
if [[ "$visibility" != public || -z "$default_branch" || "$branch" == "$default_branch" ]]; then
  echo 'The archive target must be a separate branch in a public repository.' >&2
  exit 1
fi
if [[ -e "$out_dir/.git" || ! -f "$out_dir/.discussion-kit-archive" || $(<"$out_dir/.discussion-kit-archive") != "$marker" || ! -f "$out_dir/meta.json" || ! -f "$out_dir/posts/index.json" || ! -f "$out_dir/posts/comment-index.json" ]]; then
  echo 'Use a fresh, complete Discussion Kit snapshot for this repository.' >&2
  exit 1
fi

cd "$out_dir"
remote="https://github.com/$repository.git"
git_remote() {
  git -c credential.helper= -c 'credential.helper=!gh auth git-credential' "$@"
}

git init --quiet --initial-branch=archive-snapshot
existing=$(git_remote ls-remote --refs "$remote" "$target_ref")
expected_tip=''
if [[ -n "$existing" ]]; then
  encoded_branch=$(jq -nr --arg branch "$branch" '$branch | @uri')
  protected=$(gh api "repos/$repository/branches/$encoded_branch" --jq .protected)
  if [[ "$protected" != false ]]; then
    echo 'A protected branch cannot be used for archive snapshots.' >&2
    exit 1
  fi

  git_remote fetch --quiet --no-tags --depth=1 "$remote" "$target_ref"
  existing_marker=$(git show FETCH_HEAD:.discussion-kit-archive 2>/dev/null || true)
  if [[ "$existing_marker" != "$marker" ]]; then
    echo 'The target branch is not a Discussion Kit archive for this repository. Choose a new archive branch.' >&2
    exit 1
  fi
  expected_tip=$(git rev-parse FETCH_HEAD)
fi

git add --all
git -c user.name='github-actions[bot]' \
    -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
    commit --quiet -m 'Refresh the public discussion archive'
git_remote push --force-with-lease="$target_ref:$expected_tip" "$remote" "HEAD:$target_ref"
