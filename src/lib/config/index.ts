import userConfig from '$forum-config';
import fallbackLogo from '../assets/favicon.svg';
import { managedForum } from '../managed';
import { applyRepoFallback, buildThemeCss, mergeConfig, resolveForumUrls, type ForumConfig } from './schema';

const oauth = userConfig.auth?.oauth;
const resolved = mergeConfig(managedForum ? {
	site: { name: `${managedForum.repo} Discussions`, headerName: managedForum.repo, sourceUrl: managedForum.sourceUrl },
	repo: { owner: managedForum.owner, name: managedForum.repo },
	auth: { allowToken: false },
	content: { articles: { enabled: false } }
} : {
	...userConfig,
	auth: {
		...userConfig.auth,
		oauth: {
			clientId: oauth?.clientId ?? import.meta.env.VITE_GITHUB_APP_CLIENT_ID ?? '',
			proxyUrl: oauth?.proxyUrl ?? import.meta.env.VITE_GITHUB_OAUTH_PROXY_URL ?? '',
			attachmentUrl: oauth?.attachmentUrl ?? import.meta.env.VITE_DISCUSSIONS_ATTACHMENT_URL ?? ''
		}
	}
});
applyRepoFallback(resolved, import.meta.env.VITE_DISCUSSIONS_REPOSITORY ?? '');
applyRepoFallback(resolved, __GF_REPOSITORY__);
resolved.site.headerName ||= resolved.site.name;

export const forumConfig: ForumConfig = resolved;
export const themeCss = buildThemeCss(resolved.theme);

export const {
	configIncomplete,
	githubForumUrl,
	githubRepositoryDiscussionsUrl,
	projectHomeUrl,
	siteLogoUrl,
	siteSourceUrl,
	heroImageUrl,
	githubDiscussionUrl,
	githubNewDiscussionUrl
} = resolveForumUrls(resolved, __GF_REPOSITORY__, fallbackLogo);

export type { ForumConfig } from './schema';
