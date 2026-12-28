/**
 * The connectors offered on the Plugins page. Each one is an MCP server that its
 * maker documents; every address and package name here was checked against the
 * live service or its registry before it was added. Copy lives in the locale
 * dictionaries under `about.<id>`, `ask.<id>`, and, for some, `note.<id>`.
 */

/** Groups of the page, in display order. */
export const CATEGORIES = ['code', 'browser', 'cloud', 'data', 'watch', 'work', 'design', 'business', 'search', 'life'] as const

/** Group a connector belongs to. */
export type ConnectorCategory = typeof CATEGORIES[number]

/** What one form field asks for; names its `field.<label>` copy. */
export type ConnectorFieldLabel =
  | 'accessToken' | 'apiKey' | 'clientId' | 'clientSecret' | 'collection'
  | 'connectionString' | 'host' | 'password' | 'port' | 'serverUrl'

/** One value the user types to connect. */
export interface ConnectorField {
  /** Environment variable, or the name a header refers to. */
  readonly key: string
  /** Which copy describes it. */
  readonly label: ConnectorFieldLabel
  /** Whether it goes to the encrypted vault instead of the settings file. */
  readonly secret: boolean
  /** Whether the connection works without it. */
  readonly optional?: boolean
  /** Sample value of a field that is not secret. */
  readonly example?: string
}

/** How the connection starts. */
export type ConnectorLaunch =
  /** A web service the user signs in to on its own page. */
  | { readonly kind: 'account'; readonly url: string }
  /** A web service that needs no sign-in page; a header may carry a key. */
  | { readonly kind: 'remote'; readonly url: string; readonly headers?: Readonly<Record<string, string>> }
  /** A program that runs on this computer. */
  | {
    readonly kind: 'program'
    readonly command: 'npx' | 'uvx'
    readonly args: readonly string[]
    readonly env?: Readonly<Record<string, string>>
  }

/** One connector of the page. */
export interface Connector {
  /** Stable id, which is also the MCP server name. */
  readonly id: string
  /** Product name, the same in every language. */
  readonly name: string
  readonly category: ConnectorCategory
  /** Whether the maker of the service publishes it, or other people do. */
  readonly maker: 'official' | 'community'
  /** Page with more information. */
  readonly site: string
  readonly launch: ConnectorLaunch
  /** Values to ask for; absent when none are needed. */
  readonly fields?: readonly ConnectorField[]
  /** Page where the user creates the key. */
  readonly keyPage?: string
}

/** Every connector, grouped by category. */
export const CONNECTORS = [
  {
    id: 'github', name: 'GitHub', category: 'code', maker: 'official',
    site: 'https://github.com',
    launch: { kind: 'remote', url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: 'Bearer {{TOKEN}}' } },
    fields: [
      { key: 'TOKEN', label: 'accessToken', secret: true },
    ],
    keyPage: 'https://github.com/settings/personal-access-tokens/new',
  },
  {
    id: 'gitlab', name: 'GitLab', category: 'code', maker: 'official',
    site: 'https://gitlab.com',
    launch: { kind: 'account', url: 'https://gitlab.com/api/v4/mcp' },
  },
  {
    id: 'context7', name: 'Context7', category: 'code', maker: 'official',
    site: 'https://context7.com',
    launch: { kind: 'remote', url: 'https://mcp.context7.com/mcp' },
  },
  {
    id: 'deepwiki', name: 'DeepWiki', category: 'code', maker: 'official',
    site: 'https://deepwiki.com',
    launch: { kind: 'remote', url: 'https://mcp.deepwiki.com/mcp' },
  },
  {
    id: 'grep', name: 'Grep', category: 'code', maker: 'official',
    site: 'https://grep.app',
    launch: { kind: 'remote', url: 'https://mcp.grep.app' },
  },
  {
    id: 'microsoft-learn', name: 'Microsoft Learn', category: 'code', maker: 'official',
    site: 'https://learn.microsoft.com',
    launch: { kind: 'remote', url: 'https://learn.microsoft.com/api/mcp' },
  },
  {
    id: 'aws-docs', name: 'AWS Knowledge', category: 'code', maker: 'official',
    site: 'https://docs.aws.amazon.com',
    launch: { kind: 'remote', url: 'https://knowledge-mcp.global.api.aws' },
  },
  {
    id: 'huggingface', name: 'Hugging Face', category: 'code', maker: 'official',
    site: 'https://huggingface.co',
    launch: { kind: 'remote', url: 'https://huggingface.co/mcp' },
  },
  {
    id: 'svelte', name: 'Svelte', category: 'code', maker: 'official',
    site: 'https://svelte.dev',
    launch: { kind: 'remote', url: 'https://mcp.svelte.dev/mcp' },
  },
  {
    id: 'astro', name: 'Astro', category: 'code', maker: 'official',
    site: 'https://astro.build',
    launch: { kind: 'remote', url: 'https://mcp.docs.astro.build/mcp' },
  },
  {
    id: 'angular', name: 'Angular', category: 'code', maker: 'official',
    site: 'https://angular.dev',
    launch: { kind: 'program', command: 'npx', args: ['-y', '@angular/cli', 'mcp'] },
  },
  {
    id: 'shadcn', name: 'shadcn/ui', category: 'code', maker: 'official',
    site: 'https://ui.shadcn.com',
    launch: { kind: 'program', command: 'npx', args: ['-y', 'shadcn@latest', 'mcp'] },
  },
  {
    id: 'magic-ui', name: 'Magic UI', category: 'code', maker: 'official',
    site: 'https://magicui.design',
    launch: { kind: 'program', command: 'npx', args: ['-y', '@magicuidesign/mcp@latest'] },
  },
  {
    id: 'eslint', name: 'ESLint', category: 'code', maker: 'official',
    site: 'https://eslint.org',
    launch: { kind: 'program', command: 'npx', args: ['-y', '@eslint/mcp@latest'] },
  },
  {
    id: 'postman', name: 'Postman', category: 'code', maker: 'official',
    site: 'https://www.postman.com',
    launch: { kind: 'program', command: 'npx', args: ['-y', '@postman/postman-mcp-server'] },
    fields: [
      { key: 'POSTMAN_API_KEY', label: 'apiKey', secret: true },
    ],
    keyPage: 'https://go.postman.co/settings/me/api-keys',
  },
  {
    id: 'semgrep', name: 'Semgrep', category: 'code', maker: 'official',
    site: 'https://semgrep.dev',
    launch: { kind: 'account', url: 'https://mcp.semgrep.ai/mcp' },
  },
  {
    id: 'buildkite', name: 'Buildkite', category: 'code', maker: 'official',
    site: 'https://buildkite.com',
    launch: { kind: 'account', url: 'https://mcp.buildkite.com/mcp' },
  },
  {
    id: 'expo', name: 'Expo', category: 'code', maker: 'official',
    site: 'https://expo.dev',
    launch: { kind: 'account', url: 'https://mcp.expo.dev/mcp' },
  },
  {
    id: 'n8n', name: 'n8n', category: 'code', maker: 'community',
    site: 'https://n8n.io',
    launch: { kind: 'program', command: 'npx', args: ['-y', 'n8n-mcp'] },
  },
  {
    id: 'playwright', name: 'Playwright', category: 'browser', maker: 'official',
    site: 'https://playwright.dev',
    launch: { kind: 'program', command: 'npx', args: ['-y', '@playwright/mcp@latest'] },
  },
  {
    id: 'chrome-devtools', name: 'Chrome DevTools', category: 'browser', maker: 'official',
    site: 'https://developer.chrome.com/docs/devtools',
    launch: { kind: 'program', command: 'npx', args: ['-y', 'chrome-devtools-mcp@latest'] },
  },
  {
    id: 'mobile', name: 'Mobile MCP', category: 'browser', maker: 'community',
    site: 'https://github.com/mobile-next/mobile-mcp',
    launch: { kind: 'program', command: 'npx', args: ['-y', '@mobilenext/mobile-mcp@latest'] },
  },
  {
    id: 'jam', name: 'Jam', category: 'browser', maker: 'official',
    site: 'https://jam.dev',
    launch: { kind: 'account', url: 'https://mcp.jam.dev/mcp' },
  },
  {
    id: 'globalping', name: 'Globalping', category: 'browser', maker: 'official',
    site: 'https://globalping.io',
    launch: { kind: 'account', url: 'https://mcp.globalping.dev/mcp' },
  },
  {
    id: 'vercel', name: 'Vercel', category: 'cloud', maker: 'official',
    site: 'https://vercel.com',
    launch: { kind: 'account', url: 'https://mcp.vercel.com' },
  },
  {
    id: 'netlify', name: 'Netlify', category: 'cloud', maker: 'official',
    site: 'https://www.netlify.com',
    launch: { kind: 'account', url: 'https://netlify-mcp.netlify.app/mcp' },
  },
  {
    id: 'cloudflare', name: 'Cloudflare', category: 'cloud', maker: 'official',
    site: 'https://www.cloudflare.com',
    launch: { kind: 'account', url: 'https://mcp.cloudflare.com/mcp' },
  },
  {
    id: 'cloudflare-docs', name: 'Cloudflare Docs', category: 'cloud', maker: 'official',
    site: 'https://developers.cloudflare.com',
    launch: { kind: 'remote', url: 'https://docs.mcp.cloudflare.com/mcp' },
  },
  {
    id: 'render', name: 'Render', category: 'cloud', maker: 'official',
    site: 'https://render.com',
    launch: { kind: 'remote', url: 'https://mcp.render.com/mcp', headers: { Authorization: 'Bearer {{API_KEY}}' } },
    fields: [
      { key: 'API_KEY', label: 'apiKey', secret: true },
    ],
    keyPage: 'https://dashboard.render.com/u/settings#api-keys',
  },
  {
    id: 'railway', name: 'Railway', category: 'cloud', maker: 'official',
    site: 'https://railway.com',
    launch: { kind: 'account', url: 'https://mcp.railway.com' },
  },
  {
    id: 'digitalocean', name: 'DigitalOcean', category: 'cloud', maker: 'official',
    site: 'https://www.digitalocean.com',
    launch: { kind: 'program', command: 'npx', args: ['-y', '@digitalocean/mcp', '--services', 'apps,droplets,databases'] },
    fields: [
      { key: 'DIGITALOCEAN_API_TOKEN', label: 'accessToken', secret: true },
    ],
    keyPage: 'https://cloud.digitalocean.com/account/api/tokens',
  },
  {
    id: 'heroku', name: 'Heroku', category: 'cloud', maker: 'official',
    site: 'https://www.heroku.com',
    launch: { kind: 'program', command: 'npx', args: ['-y', '@heroku/mcp-server'] },
    fields: [
      { key: 'HEROKU_API_KEY', label: 'apiKey', secret: true },
    ],
    keyPage: 'https://dashboard.heroku.com/account',
  },
  {
    id: 'azure', name: 'Azure', category: 'cloud', maker: 'official',
    site: 'https://azure.microsoft.com',
    launch: { kind: 'program', command: 'npx', args: ['-y', '@azure/mcp@latest', 'server', 'start'] },
  },
  {
    id: 'google-cloud', name: 'Google Cloud', category: 'cloud', maker: 'official',
    site: 'https://cloud.google.com',
    launch: { kind: 'program', command: 'npx', args: ['-y', '@google-cloud/gcloud-mcp'] },
  },
  {
    id: 'firebase', name: 'Firebase', category: 'cloud', maker: 'official',
    site: 'https://firebase.google.com',
    launch: { kind: 'program', command: 'npx', args: ['-y', 'firebase-tools@latest', 'mcp'] },
  },
  {
    id: 'kubernetes', name: 'Kubernetes', category: 'cloud', maker: 'community',
    site: 'https://github.com/containers/kubernetes-mcp-server',
    launch: { kind: 'program', command: 'npx', args: ['-y', 'kubernetes-mcp-server@latest'] },
  },
  {
    id: 'supabase', name: 'Supabase', category: 'data', maker: 'official',
    site: 'https://supabase.com',
    launch: { kind: 'account', url: 'https://mcp.supabase.com/mcp' },
  },
  {
    id: 'neon', name: 'Neon', category: 'data', maker: 'official',
    site: 'https://neon.com',
    launch: { kind: 'account', url: 'https://mcp.neon.tech/mcp' },
  },
  {
    id: 'prisma', name: 'Prisma', category: 'data', maker: 'official',
    site: 'https://www.prisma.io',
    launch: { kind: 'account', url: 'https://mcp.prisma.io/mcp' },
  },
  {
    id: 'postgres', name: 'PostgreSQL', category: 'data', maker: 'community',
    site: 'https://github.com/crystaldba/postgres-mcp',
    launch: { kind: 'program', command: 'uvx', args: ['postgres-mcp', '--access-mode=restricted'] },
    fields: [
      { key: 'DATABASE_URI', label: 'connectionString', secret: true },
    ],
  },
  {
    id: 'mongodb', name: 'MongoDB', category: 'data', maker: 'official',
    site: 'https://www.mongodb.com',
    launch: { kind: 'program', command: 'npx', args: ['-y', 'mongodb-mcp-server@latest', '--readOnly'] },
    fields: [
      { key: 'MDB_MCP_CONNECTION_STRING', label: 'connectionString', secret: true },
    ],
  },
  {
    id: 'redis', name: 'Redis', category: 'data', maker: 'official',
    site: 'https://redis.io',
    launch: { kind: 'program', command: 'uvx', args: ['--from', 'redis-mcp-server@latest', 'redis-mcp-server'] },
    fields: [
      { key: 'REDIS_HOST', label: 'host', secret: false, example: '127.0.0.1' },
      { key: 'REDIS_PORT', label: 'port', secret: false, example: '6379' },
      { key: 'REDIS_PWD', label: 'password', secret: true, optional: true },
    ],
  },
  {
    id: 'qdrant', name: 'Qdrant', category: 'data', maker: 'official',
    site: 'https://qdrant.tech',
    launch: { kind: 'program', command: 'uvx', args: ['mcp-server-qdrant'] },
    fields: [
      { key: 'QDRANT_URL', label: 'serverUrl', secret: false, example: 'http://localhost:6333' },
      { key: 'COLLECTION_NAME', label: 'collection', secret: false, example: 'notes' },
      { key: 'QDRANT_API_KEY', label: 'apiKey', secret: true, optional: true },
    ],
  },
  {
    id: 'airtable', name: 'Airtable', category: 'data', maker: 'official',
    site: 'https://airtable.com',
    launch: { kind: 'account', url: 'https://mcp.airtable.com/mcp' },
  },
  {
    id: 'sentry', name: 'Sentry', category: 'watch', maker: 'official',
    site: 'https://sentry.io',
    launch: { kind: 'account', url: 'https://mcp.sentry.dev/mcp' },
  },
  {
    id: 'grafana', name: 'Grafana', category: 'watch', maker: 'official',
    site: 'https://grafana.com',
    launch: { kind: 'program', command: 'uvx', args: ['mcp-grafana'] },
    fields: [
      { key: 'GRAFANA_URL', label: 'serverUrl', secret: false, example: 'http://localhost:3000' },
      { key: 'GRAFANA_SERVICE_ACCOUNT_TOKEN', label: 'accessToken', secret: true },
    ],
  },
  {
    id: 'honeycomb', name: 'Honeycomb', category: 'watch', maker: 'official',
    site: 'https://www.honeycomb.io',
    launch: { kind: 'account', url: 'https://mcp.honeycomb.io/mcp' },
  },
  {
    id: 'posthog', name: 'PostHog', category: 'watch', maker: 'official',
    site: 'https://posthog.com',
    launch: { kind: 'account', url: 'https://mcp.posthog.com/mcp' },
  },
  {
    id: 'mixpanel', name: 'Mixpanel', category: 'watch', maker: 'official',
    site: 'https://mixpanel.com',
    launch: { kind: 'account', url: 'https://mcp.mixpanel.com/mcp' },
  },
  {
    id: 'amplitude', name: 'Amplitude', category: 'watch', maker: 'official',
    site: 'https://amplitude.com',
    launch: { kind: 'account', url: 'https://mcp.amplitude.com/mcp' },
  },
  {
    id: 'incident-io', name: 'incident.io', category: 'watch', maker: 'official',
    site: 'https://incident.io',
    launch: { kind: 'account', url: 'https://mcp.incident.io/mcp' },
  },
  {
    id: 'notion', name: 'Notion', category: 'work', maker: 'official',
    site: 'https://www.notion.com',
    launch: { kind: 'account', url: 'https://mcp.notion.com/mcp' },
  },
  {
    id: 'linear', name: 'Linear', category: 'work', maker: 'official',
    site: 'https://linear.app',
    launch: { kind: 'account', url: 'https://mcp.linear.app/mcp' },
  },
  {
    id: 'atlassian', name: 'Jira · Confluence', category: 'work', maker: 'official',
    site: 'https://www.atlassian.com',
    launch: { kind: 'account', url: 'https://mcp.atlassian.com/v1/mcp' },
  },
  {
    id: 'google-workspace', name: 'Google Workspace', category: 'work', maker: 'community',
    site: 'https://github.com/taylorwilsdon/google_workspace_mcp',
    launch: { kind: 'program', command: 'uvx', args: ['workspace-mcp', '--tool-tier', 'core'], env: { OAUTHLIB_INSECURE_TRANSPORT: '1' } },
    fields: [
      { key: 'GOOGLE_OAUTH_CLIENT_ID', label: 'clientId', secret: false, example: '0000-xxxx.apps.googleusercontent.com' },
      { key: 'GOOGLE_OAUTH_CLIENT_SECRET', label: 'clientSecret', secret: true },
    ],
    keyPage: 'https://console.cloud.google.com/apis/credentials',
  },
  {
    id: 'slack', name: 'Slack', category: 'work', maker: 'community',
    site: 'https://github.com/korotovsky/slack-mcp-server',
    launch: { kind: 'program', command: 'npx', args: ['-y', 'slack-mcp-server@latest', '--transport', 'stdio'] },
    fields: [
      { key: 'SLACK_MCP_XOXP_TOKEN', label: 'accessToken', secret: true },
    ],
    keyPage: 'https://api.slack.com/apps',
  },
  {
    id: 'todoist', name: 'Todoist', category: 'work', maker: 'official',
    site: 'https://www.todoist.com',
    launch: { kind: 'account', url: 'https://ai.todoist.net/mcp' },
  },
  {
    id: 'monday', name: 'monday.com', category: 'work', maker: 'official',
    site: 'https://monday.com',
    launch: { kind: 'account', url: 'https://mcp.monday.com/mcp' },
  },
  {
    id: 'clickup', name: 'ClickUp', category: 'work', maker: 'official',
    site: 'https://clickup.com',
    launch: { kind: 'account', url: 'https://mcp.clickup.com/mcp' },
  },
  {
    id: 'miro', name: 'Miro', category: 'work', maker: 'official',
    site: 'https://miro.com',
    launch: { kind: 'account', url: 'https://mcp.miro.com' },
  },
  {
    id: 'lucid', name: 'Lucid', category: 'work', maker: 'official',
    site: 'https://lucid.co',
    launch: { kind: 'account', url: 'https://mcp.lucid.app/mcp' },
  },
  {
    id: 'coda', name: 'Coda', category: 'work', maker: 'official',
    site: 'https://coda.io',
    launch: { kind: 'account', url: 'https://coda.io/apis/mcp' },
  },
  {
    id: 'gitbook', name: 'GitBook', category: 'work', maker: 'official',
    site: 'https://www.gitbook.com',
    launch: { kind: 'account', url: 'https://mcp.gitbook.com/mcp' },
  },
  {
    id: 'obsidian', name: 'Obsidian', category: 'work', maker: 'community',
    site: 'https://github.com/MarkusPfundstein/mcp-obsidian',
    launch: { kind: 'program', command: 'uvx', args: ['mcp-obsidian'], env: { OBSIDIAN_HOST: '127.0.0.1', OBSIDIAN_PORT: '27124' } },
    fields: [
      { key: 'OBSIDIAN_API_KEY', label: 'apiKey', secret: true },
    ],
  },
  {
    id: 'evernote', name: 'Evernote', category: 'work', maker: 'official',
    site: 'https://evernote.com',
    launch: { kind: 'account', url: 'https://mcp.evernote.com/mcp' },
  },
  {
    id: 'mem', name: 'Mem', category: 'work', maker: 'official',
    site: 'https://mem.ai',
    launch: { kind: 'account', url: 'https://mcp.mem.ai/mcp' },
  },
  {
    id: 'dropbox', name: 'Dropbox', category: 'work', maker: 'official',
    site: 'https://www.dropbox.com',
    launch: { kind: 'account', url: 'https://mcp.dropbox.com/mcp' },
  },
  {
    id: 'calendly', name: 'Calendly', category: 'work', maker: 'official',
    site: 'https://calendly.com',
    launch: { kind: 'account', url: 'https://mcp.calendly.com' },
  },
  {
    id: 'cal-com', name: 'Cal.com', category: 'work', maker: 'official',
    site: 'https://cal.com',
    launch: { kind: 'account', url: 'https://mcp.cal.com/mcp' },
  },
  {
    id: 'fireflies', name: 'Fireflies', category: 'work', maker: 'official',
    site: 'https://fireflies.ai',
    launch: { kind: 'account', url: 'https://api.fireflies.ai/mcp' },
  },
  {
    id: 'granola', name: 'Granola', category: 'work', maker: 'official',
    site: 'https://www.granola.ai',
    launch: { kind: 'account', url: 'https://mcp.granola.ai/mcp' },
  },
  {
    id: 'zapier', name: 'Zapier', category: 'work', maker: 'official',
    site: 'https://zapier.com',
    launch: { kind: 'account', url: 'https://mcp.zapier.com/api/mcp/mcp' },
  },
  {
    id: 'make', name: 'Make', category: 'work', maker: 'official',
    site: 'https://www.make.com',
    launch: { kind: 'account', url: 'https://mcp.make.com' },
  },
  {
    id: 'figma', name: 'Figma', category: 'design', maker: 'community',
    site: 'https://github.com/GLips/Figma-Context-MCP',
    launch: { kind: 'program', command: 'npx', args: ['-y', 'figma-developer-mcp', '--stdio'] },
    fields: [
      { key: 'FIGMA_API_KEY', label: 'accessToken', secret: true },
    ],
    keyPage: 'https://www.figma.com/settings',
  },
  {
    id: 'canva', name: 'Canva', category: 'design', maker: 'official',
    site: 'https://www.canva.com',
    launch: { kind: 'account', url: 'https://mcp.canva.com/mcp' },
  },
  {
    id: 'excalidraw', name: 'Excalidraw', category: 'design', maker: 'official',
    site: 'https://excalidraw.com',
    launch: { kind: 'remote', url: 'https://mcp.excalidraw.com/mcp' },
  },
  {
    id: 'mermaid', name: 'Mermaid', category: 'design', maker: 'official',
    site: 'https://mermaid.ai',
    launch: { kind: 'account', url: 'https://mcp.mermaid.ai/mcp' },
  },
  {
    id: 'drawio', name: 'draw.io', category: 'design', maker: 'official',
    site: 'https://www.drawio.com',
    launch: { kind: 'program', command: 'npx', args: ['-y', '@drawio/mcp'] },
  },
  {
    id: 'gamma', name: 'Gamma', category: 'design', maker: 'official',
    site: 'https://gamma.app',
    launch: { kind: 'account', url: 'https://mcp.gamma.app/mcp' },
  },
  {
    id: 'webflow', name: 'Webflow', category: 'design', maker: 'official',
    site: 'https://webflow.com',
    launch: { kind: 'account', url: 'https://mcp.webflow.com/mcp' },
  },
  {
    id: 'wix', name: 'Wix', category: 'design', maker: 'official',
    site: 'https://www.wix.com',
    launch: { kind: 'account', url: 'https://mcp.wix.com/mcp' },
  },
  {
    id: 'wordpress', name: 'WordPress.com', category: 'design', maker: 'official',
    site: 'https://wordpress.com',
    launch: { kind: 'account', url: 'https://public-api.wordpress.com/wpcom/v2/mcp/v1' },
  },
  {
    id: 'sanity', name: 'Sanity', category: 'design', maker: 'official',
    site: 'https://www.sanity.io',
    launch: { kind: 'account', url: 'https://mcp.sanity.io' },
  },
  {
    id: 'contentful', name: 'Contentful', category: 'design', maker: 'official',
    site: 'https://www.contentful.com',
    launch: { kind: 'account', url: 'https://mcp.contentful.com/mcp' },
  },
  {
    id: 'cloudinary', name: 'Cloudinary', category: 'design', maker: 'official',
    site: 'https://cloudinary.com',
    launch: { kind: 'account', url: 'https://mcp.cloudinary.com/mcp' },
  },
  {
    id: 'replicate', name: 'Replicate', category: 'design', maker: 'official',
    site: 'https://replicate.com',
    launch: { kind: 'account', url: 'https://mcp.replicate.com/mcp' },
  },
  {
    id: 'elevenlabs', name: 'ElevenLabs', category: 'design', maker: 'official',
    site: 'https://elevenlabs.io',
    launch: { kind: 'program', command: 'uvx', args: ['elevenlabs-mcp'] },
    fields: [
      { key: 'ELEVENLABS_API_KEY', label: 'apiKey', secret: true },
    ],
    keyPage: 'https://elevenlabs.io/app/settings/api-keys',
  },
  {
    id: 'blender', name: 'Blender', category: 'design', maker: 'community',
    site: 'https://github.com/ahujasid/blender-mcp',
    launch: { kind: 'program', command: 'uvx', args: ['blender-mcp'] },
  },
  {
    id: 'stripe', name: 'Stripe', category: 'business', maker: 'official',
    site: 'https://stripe.com',
    launch: { kind: 'account', url: 'https://mcp.stripe.com' },
  },
  {
    id: 'paypal', name: 'PayPal', category: 'business', maker: 'official',
    site: 'https://www.paypal.com',
    launch: { kind: 'account', url: 'https://mcp.paypal.com/mcp' },
  },
  {
    id: 'square', name: 'Square', category: 'business', maker: 'official',
    site: 'https://squareup.com',
    launch: { kind: 'account', url: 'https://mcp.squareup.com/mcp' },
  },
  {
    id: 'plaid', name: 'Plaid', category: 'business', maker: 'official',
    site: 'https://plaid.com',
    launch: { kind: 'account', url: 'https://mcp.plaid.com/mcp' },
  },
  {
    id: 'shopify', name: 'Shopify Dev', category: 'business', maker: 'official',
    site: 'https://shopify.dev',
    launch: { kind: 'program', command: 'npx', args: ['-y', '@shopify/dev-mcp@latest'] },
  },
  {
    id: 'hubspot', name: 'HubSpot', category: 'business', maker: 'official',
    site: 'https://www.hubspot.com',
    launch: { kind: 'program', command: 'npx', args: ['-y', '@hubspot/mcp-server'] },
    fields: [
      { key: 'PRIVATE_APP_ACCESS_TOKEN', label: 'accessToken', secret: true },
    ],
    keyPage: 'https://app.hubspot.com/private-apps',
  },
  {
    id: 'intercom', name: 'Intercom', category: 'business', maker: 'official',
    site: 'https://www.intercom.com',
    launch: { kind: 'account', url: 'https://mcp.intercom.com/mcp' },
  },
  {
    id: 'attio', name: 'Attio', category: 'business', maker: 'official',
    site: 'https://attio.com',
    launch: { kind: 'account', url: 'https://mcp.attio.com/mcp' },
  },
  {
    id: 'apollo', name: 'Apollo', category: 'business', maker: 'official',
    site: 'https://www.apollo.io',
    launch: { kind: 'account', url: 'https://mcp.apollo.io/mcp' },
  },
  {
    id: 'klaviyo', name: 'Klaviyo', category: 'business', maker: 'official',
    site: 'https://www.klaviyo.com',
    launch: { kind: 'account', url: 'https://mcp.klaviyo.com/mcp' },
  },
  {
    id: 'semrush', name: 'Semrush', category: 'business', maker: 'official',
    site: 'https://www.semrush.com',
    launch: { kind: 'account', url: 'https://mcp.semrush.com/v1/mcp' },
  },
  {
    id: 'resend', name: 'Resend', category: 'business', maker: 'official',
    site: 'https://resend.com',
    launch: { kind: 'program', command: 'npx', args: ['-y', 'resend-mcp'] },
    fields: [
      { key: 'RESEND_API_KEY', label: 'apiKey', secret: true },
    ],
    keyPage: 'https://resend.com/api-keys',
  },
  {
    id: 'brave', name: 'Brave Search', category: 'search', maker: 'official',
    site: 'https://brave.com/search/api',
    launch: { kind: 'program', command: 'npx', args: ['-y', '@brave/brave-search-mcp-server', '--transport', 'stdio'] },
    fields: [
      { key: 'BRAVE_API_KEY', label: 'apiKey', secret: true },
    ],
    keyPage: 'https://api-dashboard.search.brave.com/app/keys',
  },
  {
    id: 'tavily', name: 'Tavily', category: 'search', maker: 'official',
    site: 'https://tavily.com',
    launch: { kind: 'account', url: 'https://mcp.tavily.com/mcp' },
  },
  {
    id: 'exa', name: 'Exa', category: 'search', maker: 'official',
    site: 'https://exa.ai',
    launch: { kind: 'remote', url: 'https://mcp.exa.ai/mcp' },
  },
  {
    id: 'perplexity', name: 'Perplexity', category: 'search', maker: 'official',
    site: 'https://www.perplexity.ai',
    launch: { kind: 'program', command: 'npx', args: ['-y', '@perplexity-ai/mcp-server'] },
    fields: [
      { key: 'PERPLEXITY_API_KEY', label: 'apiKey', secret: true },
    ],
    keyPage: 'https://www.perplexity.ai/account/api/keys',
  },
  {
    id: 'firecrawl', name: 'Firecrawl', category: 'search', maker: 'official',
    site: 'https://www.firecrawl.dev',
    launch: { kind: 'program', command: 'npx', args: ['-y', 'firecrawl-mcp'] },
    fields: [
      { key: 'FIRECRAWL_API_KEY', label: 'apiKey', secret: true },
    ],
    keyPage: 'https://www.firecrawl.dev/app/api-keys',
  },
  {
    id: 'apify', name: 'Apify', category: 'search', maker: 'official',
    site: 'https://apify.com',
    launch: { kind: 'account', url: 'https://mcp.apify.com' },
  },
  {
    id: 'duckduckgo', name: 'DuckDuckGo', category: 'search', maker: 'community',
    site: 'https://github.com/nickclyde/duckduckgo-mcp-server',
    launch: { kind: 'program', command: 'uvx', args: ['duckduckgo-mcp-server'] },
  },
  {
    id: 'wikipedia', name: 'Wikipedia', category: 'search', maker: 'community',
    site: 'https://github.com/rudra-ravi/wikipedia-mcp',
    launch: { kind: 'program', command: 'uvx', args: ['wikipedia-mcp'] },
  },
  {
    id: 'arxiv', name: 'arXiv', category: 'search', maker: 'community',
    site: 'https://github.com/blazickjp/arxiv-mcp-server',
    launch: { kind: 'program', command: 'uvx', args: ['arxiv-mcp-server'] },
  },
  {
    id: 'excel', name: 'Excel', category: 'search', maker: 'community',
    site: 'https://github.com/haris-musa/excel-mcp-server',
    launch: { kind: 'program', command: 'uvx', args: ['excel-mcp-server', 'stdio'] },
  },
  {
    id: 'word', name: 'Word', category: 'search', maker: 'community',
    site: 'https://github.com/GongRzhe/Office-Word-MCP-Server',
    launch: { kind: 'program', command: 'uvx', args: ['--from', 'office-word-mcp-server', 'word_mcp_server'] },
  },
  {
    id: 'markitdown', name: 'MarkItDown', category: 'search', maker: 'official',
    site: 'https://github.com/microsoft/markitdown',
    launch: { kind: 'program', command: 'uvx', args: ['markitdown-mcp'] },
  },
  {
    id: 'mapbox', name: 'Mapbox', category: 'life', maker: 'official',
    site: 'https://www.mapbox.com',
    launch: { kind: 'program', command: 'npx', args: ['-y', '@mapbox/mcp-server'] },
    fields: [
      { key: 'MAPBOX_ACCESS_TOKEN', label: 'accessToken', secret: true },
    ],
    keyPage: 'https://console.mapbox.com/account/access-tokens/',
  },
  {
    id: 'airbnb', name: 'Airbnb', category: 'life', maker: 'community',
    site: 'https://github.com/openbnb-org/mcp-server-airbnb',
    launch: { kind: 'program', command: 'npx', args: ['-y', '@openbnb/mcp-server-airbnb'] },
  },
  {
    id: 'kiwi', name: 'Kiwi.com', category: 'life', maker: 'official',
    site: 'https://www.kiwi.com',
    launch: { kind: 'remote', url: 'https://mcp.kiwi.com' },
  },
] as const satisfies readonly Connector[]

/** Id of a connector on the page. */
export type ConnectorId = typeof CONNECTORS[number]['id']
