import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const github = 'https://github.com';
const maxPageBytes = 8 * 1024 * 1024;

/** @param {URL} url */
function githubBoardPath(url) {
  return url.origin === github && !url.username && !url.password
    ? url.pathname.toLowerCase().replace(/\/$/, '')
    : '';
}

/**
 * @typedef {{ sections: { name: string; categorySlugs: string[] }[]; categorySlugs: string[] }} DiscussionNavigation
 */

/**
 * GitHub's public Discussions board includes section membership and category order.
 * Only fetch GitHub itself and verify the page represents the expected source repository.
 * @param {{ repository: string; discussionBoardUrl?: string; categorySlugs?: readonly string[]; parserPath?: string }} options
 * @returns {Promise<DiscussionNavigation | null>}
 */
export async function loadDiscussionNavigation({
  repository,
  discussionBoardUrl,
  categorySlugs,
  parserPath = fileURLToPath(new URL('./parse-discussion-navigation.py', import.meta.url)),
}) {
  const match = /^([a-z\d-]+)\/([a-z\d_.-]+)$/i.exec(repository);
  if (!match || match[2] === '.' || match[2] === '..') return null;

  const repositoryUrl = `${github}/${repository}/discussions`;
  const organizationPath = `/orgs/${match[1].toLowerCase()}/discussions`;
  const organizationUrl = `${github}${organizationPath}`;
  const urls = [repositoryUrl];
  if (discussionBoardUrl) {
    try {
      if (githubBoardPath(new URL(discussionBoardUrl)) === organizationPath) {
        urls.unshift(organizationUrl);
      }
    } catch {
      // The public repository board remains an available discovery source.
    }
  }

  for (const pageUrl of urls) {
    try {
      const response = await fetch(pageUrl, {
        headers: { Accept: 'text/html', 'Accept-Language': 'en' },
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      });
      // GitHub may route a Discussions source repository to its organization board.
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location && !urls.includes(organizationUrl) &&
        githubBoardPath(new URL(location, pageUrl)) === organizationPath) {
        urls.push(organizationUrl);
        continue;
      }
      if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`);
      if (Number(response.headers.get('content-length')) > maxPageBytes) throw new Error('GitHub page is too large');
      const html = await response.text();
      if (Buffer.byteLength(html) > maxPageBytes) throw new Error('GitHub page is too large');

      const parsed = spawnSync('python3', [parserPath], {
        input: JSON.stringify({ repository, pageUrl, html, categorySlugs }),
        encoding: 'utf8',
        env: { PATH: process.env.PATH, PYTHONIOENCODING: 'utf-8' },
        timeout: 5_000,
      });
      if (parsed.error) throw parsed.error;
      if (parsed.status !== 0) throw new Error(parsed.stderr.trim() || 'GitHub categories parser failed');
      return JSON.parse(parsed.stdout);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`Could not discover GitHub discussion navigation for ${pageUrl}: ${message}`);
    }
  }
  return null;
}
