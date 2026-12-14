/** Which engine answers web searches, and the keys of the external services. */
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import { SecretField, SelectField } from './fields.tsx'
import { PluginCard } from './PluginCard.tsx'
import type { ExternalKeyField, WebSearchEnginesCardFace } from './web-search-engines-card-controller.ts'
import type {} from './slot-contract.ts'

export type WebSearchEnginesCardProps =
  PropsRuntime<'settings.plugin.item'>
  & PropsLocale<'settings.plugins'>
  & InjectFace<WebSearchEnginesCardFace>

const EXTERNAL = [['brave', 'Brave Search'], ['exa', 'Exa'], ['perplexity', 'Perplexity']] as const
const NATIVE = [
  ['deepseek', 'DeepSeek'], ['openai', 'OpenAI'], ['anthropic', 'Claude (Anthropic)'], ['google', 'Gemini'],
  ['openrouter', 'OpenRouter'], ['groq', 'Groq'], ['xai', 'Grok (xAI)'], ['qwen', 'Qwen'],
] as const

/**
 * Render the search-engine card.
 * @param props - locale copy, the card snapshot, and its form actions.
 * @returns the card.
 */
export function WebSearchEnginesCard(props: WebSearchEnginesCardProps) {
  const { t } = props
  const state = props.useWebSearchEnginesCard(snapshot => snapshot)
  const keyField = (field: ExternalKeyField, label: string) => (
    <SecretField
      id={`plugin-config-${field}`}
      label={`${label} · ${t('webSearchApiKey')}`}
      hint={t('webSearchApiKeyHint')}
      disabled={false}
      text={state.keys[field].text}
      configured={state.keys[field].configured}
      stateLabel={state.keys[field].configured ? t('webSearchApiKeySet') : t('webEnginesKeyUnset')}
      onEdit={(text) => { props.edit(field, text) }}
    />
  )
  return (
    <PluginCard
      t={t}
      titleKey="webEnginesTitle"
      descriptionKey="webEnginesDescription"
      state={state}
      onSave={props.save}
      onDiscard={props.discard}
    >
      <SelectField
        id="plugin-config-web-search-engine"
        label={t('webEnginesEngine')}
        hint={t('webEnginesEngineHint')}
        disabled={!state.writable}
        value={state.engine.text || 'auto'}
        options={[['auto', t('webEnginesAuto')], ...NATIVE, ...EXTERNAL, ['local', t('webEnginesLocal')]]}
        onSelect={(value) => { props.edit('engine', value) }}
      />
      <SelectField
        id="plugin-config-web-search-external"
        label={t('webEnginesExternal')}
        hint={t('webEnginesExternalHint')}
        disabled={!state.writable}
        value={state.external.text}
        options={[['', t('webEnginesNone')], ...EXTERNAL]}
        onSelect={(value) => { props.edit('external', value) }}
      />
      {keyField('braveKey', 'Brave Search')}
      {keyField('exaKey', 'Exa')}
      {keyField('perplexityKey', 'Perplexity')}
    </PluginCard>
  )
}
