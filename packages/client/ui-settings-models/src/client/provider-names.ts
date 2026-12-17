/**
 * Brand names for the provider routes the pi-ai catalog ships. The catalog
 * names each route by its route key (`amazon-bedrock`, `minimax-cn`), which
 * reads as configuration rather than as the company the user is choosing.
 * These are product names, the same in every locale, so they live here rather
 * than in the page's copy. The route key stays the provider's identity and
 * still shows beside the name wherever the page needs to tell two routes
 * apart (see `providerTargetLabel`).
 */
const PROVIDER_BRAND_NAMES: ReadonlyMap<string, string> = new Map(Object.entries({
  'amazon-bedrock': 'Amazon Bedrock',
  'ant-ling': 'Ant Ling',
  'anthropic': 'Anthropic',
  'azure-openai-responses': 'Azure OpenAI',
  'baseten': 'Baseten',
  'cerebras': 'Cerebras',
  'cloudflare-ai-gateway': 'Cloudflare AI Gateway',
  'cloudflare-workers-ai': 'Cloudflare Workers AI',
  'deepseek': 'DeepSeek',
  'fireworks': 'Fireworks AI',
  'github-copilot': 'GitHub Copilot',
  'google': 'Google Gemini',
  'google-vertex': 'Google Vertex AI',
  'groq': 'Groq',
  'huggingface': 'Hugging Face',
  'kimi-coding': 'Kimi Coding',
  'minimax': 'MiniMax',
  'minimax-cn': 'MiniMax China',
  'mistral': 'Mistral',
  'moonshotai': 'Moonshot AI',
  'moonshotai-cn': 'Moonshot AI China',
  'nvidia': 'NVIDIA',
  'openai': 'OpenAI',
  'openai-codex': 'OpenAI Codex',
  'opencode': 'OpenCode',
  'opencode-go': 'OpenCode Go',
  'openrouter': 'OpenRouter',
  'qwen-token-plan': 'Qwen Token Plan',
  'qwen-token-plan-cn': 'Qwen Token Plan China',
  'qwen-token-plan-individual': 'Qwen Token Plan Individual',
  'together': 'Together AI',
  'vercel-ai-gateway': 'Vercel AI Gateway',
  'xai': 'xAI',
  'xiaomi': 'Xiaomi',
  'xiaomi-token-plan-ams': 'Xiaomi Token Plan Amsterdam',
  'xiaomi-token-plan-cn': 'Xiaomi Token Plan China',
  'xiaomi-token-plan-sgp': 'Xiaomi Token Plan Singapore',
  'zai': 'Z.ai',
  'zai-coding-cn': 'Z.ai Coding China',
}))

/**
 * Name a provider row for display. A name the route was given (a profile's
 * own `displayName`, an adapter's product name) always wins; only a row whose
 * name is just its route key is upgraded to the brand name, and an unknown
 * key stays as it is.
 * @param provider - the route key.
 * @param displayName - the name the directory reported for the route.
 * @returns the name to show.
 */
export function providerBrandName(provider: string, displayName: string): string {
  if (displayName !== provider) return displayName
  return PROVIDER_BRAND_NAMES.get(provider) ?? displayName
}
