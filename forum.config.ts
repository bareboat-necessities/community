import { defineForumConfig } from './src/lib/config/schema';

const forumService = 'https://bbn-community-sign-in.chic-owlet-8340.chatgpt.site';
const proxyUrl = import.meta.env.VITE_GITHUB_OAUTH_PROXY_URL ?? '';

export default defineForumConfig({
	site: {
		name: 'Bareboat Necessities Community',
		description: 'Ask for help with BBN Marine Linux, discuss boat electronics, and share what you’re building.',
		footer: 'Bareboat Necessities'
	},
	repo: {
		owner: 'bareboat-necessities',
		name: 'lysmarine_gen'
	},
	nav: [
		{ label: 'Projects', href: 'https://bareboat-necessities.github.io/' },
		{ label: 'BBN Marine Linux', href: 'https://bareboat-necessities.github.io/my-bareboat/bareboat-os.html' }
	],
	auth: {
		allowToken: false,
		oauth: {
			clientId: import.meta.env.VITE_GITHUB_APP_CLIENT_ID ?? '',
			proxyUrl,
			attachmentUrl: import.meta.env.VITE_DISCUSSIONS_ATTACHMENT_URL ??
				(proxyUrl === `${forumService}/exchange` ? `${forumService}/attachments` : '')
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
