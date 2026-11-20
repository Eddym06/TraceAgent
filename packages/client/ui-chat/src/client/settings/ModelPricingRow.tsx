/** General Settings row for viewing and editing per-model USD pricing. */

import { useId, useState, type FormEvent } from 'react'
import type { SnapshotStore } from '@eddym06/traceagent-client-store'
import { Button, Input } from '@eddym06/traceagent-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type { ModelPrice } from '../../chat-settings.ts'
import type { ChatKey } from '../locale.ts'
import css from './ModelPricingRow.module.css'

/** Registration-side model pricing face. */
export interface ModelPricingRowInjected {
  hooks: {
    /** Persisted price table bound as useModelPricing. */
    modelPricing: SnapshotStore<Readonly<Record<string, ModelPrice>>>
  }
  /** Persist an updated price table. */
  setModelPricing: (pricing: Readonly<Record<string, ModelPrice>>) => void
}

/** Full Settings-row props. */
export type ModelPricingRowProps =
  PropsRuntime<'settings.general.item'>
  & PropsLocale<'chat'>
  & InjectFace<ModelPricingRowInjected>

/** String draft backing the inline add/edit form. */
export interface ModelPricingDraft {
  readonly model: string
  readonly inputPerMTok: string
  readonly outputPerMTok: string
  readonly cacheReadPerMTok: string
  readonly cacheWritePerMTok: string
}

/** Validation failure codes for a draft entry. */
export type ModelPricingValidationError =
  | 'invalidModel'
  | 'invalidInput'
  | 'invalidOutput'
  | 'invalidCacheRead'
  | 'invalidCacheWrite'

const ERROR_KEYS: Record<ModelPricingValidationError, ChatKey> = {
  invalidModel: 'settings.modelPricing.error.invalidModel',
  invalidInput: 'settings.modelPricing.error.invalidInput',
  invalidOutput: 'settings.modelPricing.error.invalidOutput',
  invalidCacheRead: 'settings.modelPricing.error.invalidCacheRead',
  invalidCacheWrite: 'settings.modelPricing.error.invalidCacheWrite',
}

/** Empty draft for adding a new model entry. */
export const EMPTY_MODEL_PRICING_DRAFT: ModelPricingDraft = {
  model: '',
  inputPerMTok: '',
  outputPerMTok: '',
  cacheReadPerMTok: '',
  cacheWritePerMTok: '',
}

/**
 * Create an editable draft from an existing price entry.
 * @param model - existing `provider/model` key.
 * @param price - existing USD-per-million rates.
 * @returns draft populated with stringified rates.
 */
export function draftFromModelPrice(model: string, price: ModelPrice): ModelPricingDraft {
  return {
    model,
    inputPerMTok: String(price.inputPerMTok),
    outputPerMTok: String(price.outputPerMTok),
    cacheReadPerMTok: price.cacheReadPerMTok === undefined ? '' : String(price.cacheReadPerMTok),
    cacheWritePerMTok: price.cacheWritePerMTok === undefined ? '' : String(price.cacheWritePerMTok),
  }
}

function parseNonNegativeRate(raw: string, required: boolean): number | undefined | 'invalid' {
  const trimmed = raw.trim()
  if (trimmed === '') return required ? 'invalid' : undefined
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed) || parsed < 0) return 'invalid'
  return parsed
}

export type ModelPricingValidationResult =
  | { readonly ok: true; readonly key: string; readonly price: ModelPrice }
  | { readonly ok: false; readonly error: ModelPricingValidationError }

/**
 * Validate and normalize a model pricing draft into a durable entry.
 * @param draft - user-edited draft strings.
 * @returns normalized key and {@link ModelPrice}, or a validation error code.
 */
export function validateModelPricingDraft(draft: ModelPricingDraft): ModelPricingValidationResult {
  const key = draft.model.trim()
  const slash = key.indexOf('/')
  if (slash <= 0 || slash === key.length - 1 || /\s/.test(key)) {
    return { ok: false, error: 'invalidModel' }
  }
  const input = parseNonNegativeRate(draft.inputPerMTok, true)
  if (input === undefined || input === 'invalid') return { ok: false, error: 'invalidInput' }
  const output = parseNonNegativeRate(draft.outputPerMTok, true)
  if (output === undefined || output === 'invalid') return { ok: false, error: 'invalidOutput' }
  const cacheRead = parseNonNegativeRate(draft.cacheReadPerMTok, false)
  if (cacheRead === 'invalid') return { ok: false, error: 'invalidCacheRead' }
  const cacheWrite = parseNonNegativeRate(draft.cacheWritePerMTok, false)
  if (cacheWrite === 'invalid') return { ok: false, error: 'invalidCacheWrite' }

  const price: ModelPrice = {
    inputPerMTok: input,
    outputPerMTok: output,
    ...(cacheRead === undefined ? {} : { cacheReadPerMTok: cacheRead }),
    ...(cacheWrite === undefined ? {} : { cacheWritePerMTok: cacheWrite }),
  }
  return { ok: true, key, price }
}

function formatSummary(price: ModelPrice, t: ModelPricingRowProps['t']): string {
  const parts = [
    t('settings.modelPricing.summaryBase', {
      input: String(price.inputPerMTok),
      output: String(price.outputPerMTok),
    }),
  ]
  if (price.cacheReadPerMTok !== undefined) {
    parts.push(t('settings.modelPricing.summaryCacheRead', { price: String(price.cacheReadPerMTok) }))
  }
  if (price.cacheWritePerMTok !== undefined) {
    parts.push(t('settings.modelPricing.summaryCacheWrite', { price: String(price.cacheWritePerMTok) }))
  }
  return parts.join(t('message.turnProcess.separator'))
}

/**
 * Render the General Settings row for viewing and editing `modelPricing`.
 * @param props - composed Settings slot props.
 * @returns the model pricing row and inline editor.
 */
export function ModelPricingRow({ useModelPricing, setModelPricing, t }: ModelPricingRowProps) {
  const table = useModelPricing(value => value)
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [draft, setDraft] = useState<ModelPricingDraft | null>(null)
  const [error, setError] = useState<ModelPricingValidationError | null>(null)
  const baseId = useId()

  const entries = Object.entries(table).sort(([left], [right]) => left.localeCompare(right))

  const startAdd = (): void => {
    setEditingKey(null)
    setDraft(EMPTY_MODEL_PRICING_DRAFT)
    setError(null)
  }

  const startEdit = (model: string, price: ModelPrice): void => {
    setEditingKey(model)
    setDraft(draftFromModelPrice(model, price))
    setError(null)
  }

  const closeEditor = (): void => {
    setEditingKey(null)
    setDraft(null)
    setError(null)
  }

  const removeEntry = (model: string): void => {
    const next: Record<string, ModelPrice> = {}
    for (const [key, value] of Object.entries(table)) {
      if (key !== model) next[key] = value
    }
    setModelPricing(next)
    if (editingKey === model) closeEditor()
  }

  const submitDraft = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (draft === null) return
    const result = validateModelPricingDraft(draft)
    if (!result.ok) {
      setError(result.error)
      return
    }
    const next: Record<string, ModelPrice> = {}
    for (const [key, value] of Object.entries(table)) {
      if (key !== editingKey) next[key] = value
    }
    next[result.key] = result.price
    setModelPricing(next)
    closeEditor()
  }

  const modelId = `${baseId}-model`
  const inputId = `${baseId}-input`
  const outputId = `${baseId}-output`
  const cacheReadId = `${baseId}-cache-read`
  const cacheWriteId = `${baseId}-cache-write`

  return (
    <div className={css.row}>
      <div className={css.header}>
        <div className={css.rowText}>
          <div className={css.title}>{t('settings.modelPricing.title')}</div>
          <div className={css.desc}>{t('settings.modelPricing.description')}</div>
        </div>
        {draft === null && (
          <Button variant="outline" size="sm" onClick={startAdd}>
            {t('settings.modelPricing.add')}
          </Button>
        )}
      </div>

      {entries.length === 0 && draft === null && (
        <div className={css.empty}>{t('settings.modelPricing.empty')}</div>
      )}

      {entries.length > 0 && (
        <ul className={css.list}>
          {entries.map(([model, price]) => (
            <li className={css.entry} key={model}>
              <div className={css.entryInfo}>
                <span className={css.entryModel}>{model}</span>
                <span className={css.entryRates}>{formatSummary(price, t)}</span>
              </div>
              <div className={css.entryActions}>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t('settings.modelPricing.editAria', { model })}
                  onClick={() => { startEdit(model, price) }}
                >
                  {t('settings.modelPricing.edit')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t('settings.modelPricing.removeAria', { model })}
                  onClick={() => { removeEntry(model) }}
                >
                  {t('settings.modelPricing.remove')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {draft !== null && (
        <form className={css.editor} onSubmit={submitDraft} noValidate>
          <div className={css.field}>
            <label className={css.label} htmlFor={modelId}>
              {t('settings.modelPricing.modelLabel')}
            </label>
            <Input
              id={modelId}
              type="text"
              placeholder={t('settings.modelPricing.modelPlaceholder')}
              value={draft.model}
              onChange={(event) => {
                setError(null)
                setDraft({ ...draft, model: event.target.value })
              }}
            />
          </div>

          <div className={css.grid}>
            <div className={css.field}>
              <label className={css.label} htmlFor={inputId}>
                {t('settings.modelPricing.inputLabel')}
              </label>
              <Input
                id={inputId}
                type="text"
                inputMode="decimal"
                placeholder={t('settings.modelPricing.ratePlaceholder')}
                value={draft.inputPerMTok}
                onChange={(event) => {
                  setError(null)
                  setDraft({ ...draft, inputPerMTok: event.target.value })
                }}
              />
            </div>

            <div className={css.field}>
              <label className={css.label} htmlFor={outputId}>
                {t('settings.modelPricing.outputLabel')}
              </label>
              <Input
                id={outputId}
                type="text"
                inputMode="decimal"
                placeholder={t('settings.modelPricing.ratePlaceholder')}
                value={draft.outputPerMTok}
                onChange={(event) => {
                  setError(null)
                  setDraft({ ...draft, outputPerMTok: event.target.value })
                }}
              />
            </div>

            <div className={css.field}>
              <label className={css.label} htmlFor={cacheReadId}>
                {t('settings.modelPricing.cacheReadLabel')}
              </label>
              <Input
                id={cacheReadId}
                type="text"
                inputMode="decimal"
                placeholder={t('settings.modelPricing.ratePlaceholder')}
                value={draft.cacheReadPerMTok}
                onChange={(event) => {
                  setError(null)
                  setDraft({ ...draft, cacheReadPerMTok: event.target.value })
                }}
              />
            </div>

            <div className={css.field}>
              <label className={css.label} htmlFor={cacheWriteId}>
                {t('settings.modelPricing.cacheWriteLabel')}
              </label>
              <Input
                id={cacheWriteId}
                type="text"
                inputMode="decimal"
                placeholder={t('settings.modelPricing.ratePlaceholder')}
                value={draft.cacheWritePerMTok}
                onChange={(event) => {
                  setError(null)
                  setDraft({ ...draft, cacheWritePerMTok: event.target.value })
                }}
              />
            </div>
          </div>

          {error !== null && (
            <div className={css.error} role="alert">
              {t(ERROR_KEYS[error])}
            </div>
          )}

          <div className={css.editorActions}>
            <Button variant="outline" size="sm" onClick={closeEditor}>
              {t('settings.modelPricing.cancel')}
            </Button>
            <Button variant="primary" size="sm" type="submit">
              {t('settings.modelPricing.save')}
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}
