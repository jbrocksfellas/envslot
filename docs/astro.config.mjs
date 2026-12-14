// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import starlightLinksValidator from 'starlight-links-validator';
import starlightLlmsTxt from 'starlight-llms-txt';

export default defineConfig({
	// Change this when the docs move to a custom domain.
	site: 'https://envslot.pages.dev',
	devToolbar: { enabled: false },
	integrations: [
		starlight({
			title: 'envslot',
			description: 'Self-hosted secrets and config-file sync for developers.',
			logo: { src: './src/assets/logo.svg' },
			customCss: ['./src/styles/custom.css'],
			plugins: [starlightLinksValidator(), starlightLlmsTxt()],
			lastUpdated: false,
			sidebar: [
				'getting-started',
				'install',
				'how-it-works',
				'tips',
				'alternatives',
				'troubleshooting',
				{
					label: 'Guides',
					items: [
						'guides/docker',
						'guides/cloudflare',
						'guides/railway',
						'guides/render',
						'guides/fly',
						'guides/reverse-proxy',
						'guides/backups',
						'guides/collaborators',
						'guides/personal-environments',
						'guides/mcp-servers',
						'guides/groups',
						'guides/servers-and-ci',
					],
				},
				{
					label: 'Reference',
					items: [
						'reference/envslot-toml',
						'reference/server',
						'reference/api',
						{ label: 'CLI', collapsed: true, items: [{ autogenerate: { directory: 'reference/cli' } }] },
					],
				},
			],
		}),
	],
});
