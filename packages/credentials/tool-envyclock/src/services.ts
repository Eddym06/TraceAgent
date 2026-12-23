/**
 * One harmless request per service that says whether it accepts a key, and what
 * its answer means. The request only reads the account's own data.
 * @module @eddym06/traceagent-tool-envyclock/services
 */

import type { HttpAnswer, HttpHeader, HttpTemplate } from './http.ts'

/** How one service is asked about a key. */
interface Service {
  readonly id: string
  /** Names of variables that hold its keys. */
  readonly names: RegExp
  readonly url: string
  readonly headers: readonly HttpHeader[]
}

const bearer: HttpHeader = { name: 'authorization', value: 'Bearer <<KEY>>' }

const SERVICES: readonly Service[] = [
  {
    id: 'anthropic', names: /ANTHROPIC|CLAUDE/, url: 'https://api.anthropic.com/v1/models',
    headers: [{ name: 'x-api-key', value: '<<KEY>>' }, { name: 'anthropic-version', value: '2023-06-01' }],
  },
  { id: 'openrouter', names: /OPENROUTER/, url: 'https://openrouter.ai/api/v1/key', headers: [bearer] },
  { id: 'openai', names: /OPENAI/, url: 'https://api.openai.com/v1/models', headers: [bearer] },
  { id: 'deepseek', names: /DEEPSEEK/, url: 'https://api.deepseek.com/models', headers: [bearer] },
  { id: 'groq', names: /GROQ/, url: 'https://api.groq.com/openai/v1/models', headers: [bearer] },
  { id: 'mistral', names: /MISTRAL/, url: 'https://api.mistral.ai/v1/models', headers: [bearer] },
  {
    id: 'gemini', names: /GEMINI|GOOGLE.*API_KEY/, url: 'https://generativelanguage.googleapis.com/v1beta/models',
    headers: [{ name: 'x-goog-api-key', value: '<<KEY>>' }],
  },
  { id: 'huggingface', names: /HUGGING|(?:^|_)HF_/, url: 'https://huggingface.co/api/whoami-v2', headers: [bearer] },
  { id: 'github', names: /GITHUB|(?:^|_)GH_/, url: 'https://api.github.com/user', headers: [bearer, { name: 'user-agent', value: 'TraceAgent' }] },
  { id: 'stripe', names: /STRIPE/, url: 'https://api.stripe.com/v1/balance', headers: [bearer] },
  { id: 'resend', names: /RESEND/, url: 'https://api.resend.com/domains', headers: [bearer, { name: 'user-agent', value: 'TraceAgent' }] },
  { id: 'sendgrid', names: /SENDGRID/, url: 'https://api.sendgrid.com/v3/scopes', headers: [bearer] },
  { id: 'slack', names: /SLACK/, url: 'https://slack.com/api/auth.test', headers: [bearer] },
  { id: 'telegram', names: /TELEGRAM/, url: 'https://api.telegram.org/bot<<KEY>>/getMe', headers: [] },
  { id: 'cloudflare', names: /CLOUDFLARE|(?:^|_)CF_/, url: 'https://api.cloudflare.com/client/v4/user/tokens/verify', headers: [bearer] },
  { id: 'vercel', names: /VERCEL/, url: 'https://api.vercel.com/v2/user', headers: [bearer] },
  { id: 'notion', names: /NOTION/, url: 'https://api.notion.com/v1/users/me', headers: [bearer, { name: 'notion-version', value: '2022-06-28' }] },
  { id: 'npm', names: /NPM/, url: 'https://registry.npmjs.org/-/whoami', headers: [bearer] },
]

/** Names of the services a key can be tested with. */
export const SERVICE_IDS: readonly string[] = SERVICES.map(service => service.id)

/**
 * Prepare the test of one key.
 * @param variable - the name the key is stored under.
 * @param id - the service, or undefined to recognize it by the name.
 * @returns the service and the request, in which `<<KEY>>` stands for the key.
 * @throws when no service is known for the name.
 */
export function serviceTest(variable: string, id: string | undefined): { readonly id: string; readonly template: HttpTemplate } {
  const service = SERVICES.find(candidate => id === undefined ? candidate.names.test(variable.toUpperCase()) : candidate.id === id)
  if (service === undefined) {
    throw new Error(`no test is known for ${variable}; name the service, or send a harmless request of your own with envyclock_http`)
  }
  return { id: service.id, template: { method: 'GET', url: service.url, headers: service.headers } }
}

/** What a service's answer says about a key. */
export type KeyVerdict = 'works' | 'expired' | 'revoked' | 'rejected' | 'no-permission' | 'limit' | 'unclear'

/**
 * Read a service's answer.
 * @param answer - the answer to the test request.
 * @returns what it says about the key.
 */
export function verdictOf(answer: Pick<HttpAnswer, 'status' | 'body'>): KeyVerdict {
  const { status, body } = answer
  // Slack and Telegram answer 200 also when they refuse the key, and name the reason in the body.
  const refused = status === 401 || status === 403
    || (status < 400 && /"ok"\s*:\s*false/.test(body)) || (status === 400 && /api[ _-]?key/i.test(body))
  if (status === 429 || status === 402 || /insufficient_quota|billing_hard_limit/.test(body)) return 'limit'
  if (!refused) return status < 300 ? 'works' : 'unclear'
  if (/expired/i.test(body)) return 'expired'
  if (/revoked|deactivated|disabled|deleted|inactive/i.test(body)) return 'revoked'
  if (status === 403 || /restricted|permission|missing_scope|not[ _]allowed/i.test(body)) return 'no-permission'
  return 'rejected'
}

const MEANING: Readonly<Record<KeyVerdict, string>> = {
  'works': 'The service accepts the key.',
  'expired': 'The service says that the key has expired. Ask the user for a new one with envyclock_request.',
  'revoked': 'The service says that the key was revoked or turned off. Ask the user for a new one with envyclock_request.',
  'rejected': 'The service does not know the key: it is mistyped, incomplete, or was deleted there. Ask the user to paste it again with envyclock_request.',
  'no-permission': 'The key is real, and it may not do what the test asked. The user can widen its permissions at the service, or it is meant for something narrower.',
  'limit': 'The key is real, and the account has reached a limit or has no balance.',
  'unclear': 'The answer says nothing about the key; the service may be down. Try again later.',
}

/**
 * Say what a verdict means and what to do next.
 * @param verdict - the verdict.
 * @returns one or two sentences for the model.
 */
export function meaningOf(verdict: KeyVerdict): string {
  return MEANING[verdict]
}
