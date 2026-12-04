import { defineForumConfig } from '../src/lib/config/schema';

const owner = 'bareboat-necessities';
const discussionRepository = 'lysmarine_gen';
const siteRepository = 'community';
const projectName = 'Bareboat Necessities';
const operatingSystemName = 'BBN Marine Linux';
const projectHome = `https://${owner}.github.io/`;
const forumService = 'https://bbn-community-sign-in.chic-owlet-8340.chatgpt.site';
const proxyUrl = import.meta.env.VITE_GITHUB_OAUTH_PROXY_URL ?? '';

export default defineForumConfig({
	site: {
		name: `${projectName} Community`,
		headerName: projectName,
		description: `Ask for help with ${operatingSystemName}, discuss boat electronics, and share what you’re building.`,
		homeUrl: projectHome,
		logoUrl: `${projectHome}images/${owner}-logo.svg`,
		heroImageUrl: `${projectHome}images/dockline.jpg`,
		sourceUrl: `https://github.com/${owner}/${siteRepository}`,
		footer: projectName
	},
	repo: {
		owner,
		name: discussionRepository,
		discussionBoardUrl: `https://github.com/orgs/${owner}/discussions`
	},
	nav: [
		{ label: 'Projects', href: projectHome },
		{ label: operatingSystemName, href: `${projectHome}my-bareboat/bareboat-os.html` }
	],
	auth: {
		allowToken: false,
		oauth: {
			attachmentUrl: proxyUrl === `${forumService}/exchange`
				? import.meta.env.VITE_DISCUSSIONS_ATTACHMENT_URL || `${forumService}/attachments`
				: undefined
		}
	},
	content: {
		pageSize: 20,
		sort: 'UPDATED_AT',
		sections: [
			{ name: 'Applications', categorySlugs: ['ideas', 'polls'] },
			{ name: 'Developers', categorySlugs: ['q-a'] },
			{ name: 'Sensors', categorySlugs: ['general'] },
			{ name: 'Showcase', categorySlugs: ['show-and-tell'] }
		],
		topics: { githubOnly: ['polls'] },
		articles: { enabled: false }
	},
	archive: { enabled: true, dataBranch: 'discussion-archive' },
	theme: {
		light: {
			background: '#f4f7f8',
			foreground: '#162b35',
			muted: '#e7eef0',
			mutedForeground: '#4f626e',
			card: '#ffffff',
			cardForeground: '#162b35',
			border: '#d4e0e5',
			primary: '#12615d',
			primaryForeground: '#ffffff',
			accent: '#e0efed',
			accentForeground: '#103d3a',
			ring: '#2b8179',
			link: '#125f5c'
		},
		dark: {
			background: '#111c25',
			foreground: '#e4edf0',
			muted: '#26343e',
			mutedForeground: '#a6bbc6',
			card: '#1a2833',
			cardForeground: '#e4edf0',
			border: '#344957',
			primary: '#85d5c7',
			primaryForeground: '#102b28',
			accent: '#233d44',
			accentForeground: '#caefe8',
			ring: '#85d5c7',
			link: '#9ee1d6'
		}
	}
});
