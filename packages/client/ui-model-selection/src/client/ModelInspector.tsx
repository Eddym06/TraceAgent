/**
 * Desktop model inspector: a searchable, sortable model list beside the facts
 * of the highlighted model. Hover or arrow keys inspect; click or Enter
 * selects. Benchmark figures come from the Host's cached catalogs; a model no
 * source covers says so and draws nothing.
 */

import {
  useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type CSSProperties, type KeyboardEvent, type Ref,
} from 'react'
import clsx from 'clsx'
import type {
  BenchmarkAxes, BenchmarkAxis, BenchmarkProfile, BenchmarkVariant, ModelCatalogModel,
  ModelProviderGroup, ModelSelection,
} from '@eddym06/traceagent-api-remotes/client'
import { IconCheckOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale } from '@eddym06/traceagent-client-ui-slots'
import type { BenchmarkDirectory } from './benchmarks.ts'
import type { ModelDirectoryState } from './directory.ts'
import { ModelRadar, RADAR_AXES, type RadarAxis } from './ModelRadar.tsx'
import css from './ModelInspector.module.css'

type Translate = PropsLocale<'model'>['t']

/** One selectable model with its provider. */
interface Row {
  key: string
  group: ModelProviderGroup
  model: ModelCatalogModel
}

const LEVELS = ['max', 'xhigh', 'high', 'medium', 'low', 'minimal', 'none']
const SOURCE_NAMES: Readonly<Record<BenchmarkAxis['source'], string>> = {
  'artificial-analysis': 'Artificial Analysis',
  'design-arena': 'Design Arena',
  openrouter: 'OpenRouter',
  benchlm: 'BenchLM.ai',
}
/** Wait before asking again while the Host is still reading upstream catalogs. */
const REPOLL_MS = 4000

const rowKey = (provider: string, model: string): string => `${provider}\n${model}`

/**
 * Choose the measured entry that matches a selected reasoning level.
 * @param profile - the model's benchmark profile.
 * @param effort - the selected effort id, if any.
 * @returns the exact level, else the unlabelled entry, else the strongest level.
 */
export function variantFor(profile: BenchmarkProfile, effort: string | undefined): BenchmarkVariant | undefined {
  const find = (name: string) => profile.variants.find(variant => variant.effort === name)
  const wanted = effort === 'off' ? 'none' : effort?.toLowerCase()
  return (wanted === undefined ? undefined : find(wanted))
    ?? find('default')
    ?? find('reasoning')
    ?? LEVELS.map(find).find(variant => variant !== undefined)
    ?? profile.variants[0]
}

const compact = (value: number): string => value >= 1_000_000
  ? `${Number((value / 1_000_000).toFixed(1))}M`
  : `${Math.round(value / 1000)}K`

function formatAxis(key: RadarAxis, axis: BenchmarkAxis, t: Translate): string {
  if (axis.source === 'benchlm') return t('inspector.unit.score', { value: Math.round(axis.raw) })
  if (key === 'speed') return t('inspector.unit.speed', { value: Math.round(axis.raw) })
  if (key === 'code') return t('inspector.unit.elo', { value: Math.round(axis.raw) })
  if (key === 'context') return compact(axis.raw)
  if (key === 'economy') {
    return axis.raw === 0 ? t('inspector.unit.free') : t('inspector.unit.price', { value: Number(axis.raw.toFixed(2)) })
  }
  return t('inspector.unit.index', { value: Math.round(axis.raw) })
}

/** Two letters for the model's maker: the id's vendor prefix when a router carries one, else the provider. */
const initials = (row: Row): string => {
  const slash = row.model.id.indexOf('/')
  return (slash > 0 ? row.model.id.slice(0, slash) : row.group.name).replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase()
}

/** Inspector props. */
export interface ModelInspectorProps {
  id: string
  panelRef: Ref<HTMLDivElement>
  style: CSSProperties
  state: ModelDirectoryState
  benchmarks: BenchmarkDirectory
  busy: boolean
  choose: (selection: ModelSelection) => void
  /** Apply a reasoning level to the current model without closing. */
  applyEffort: (effort: string) => void
  close: () => void
  t: Translate
}

/**
 * Render the inspector card.
 * @param props - shared directory state, benchmark directory, and selection verbs.
 * @returns the portaled card content.
 */
export function ModelInspector({
  id, panelRef, style, state, benchmarks, busy, choose, applyEffort, close, t,
}: ModelInspectorProps) {
  const data = useSyncExternalStore(fn => benchmarks.store.subscribe(fn), () => benchmarks.store.getSnapshot())
  const [query, setQuery] = useState('')
  const [provider, setProvider] = useState<string | null>(null)
  const [sort, setSort] = useState<RadarAxis | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const [preview, setPreview] = useState<string | undefined>(undefined)
  const [keyDraft, setKeyDraft] = useState('')
  const listRef = useRef<HTMLDivElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const [glider, setGlider] = useState<CSSProperties>({ opacity: 0 })
  const listId = useId()

  useEffect(() => { searchRef.current?.focus() }, [])
  useEffect(() => {
    if (state.groups.length > 0) void benchmarks.load(state.groups, false)
  }, [benchmarks, state.groups])
  useEffect(() => {
    if (data.value?.refreshing !== true) return
    const timer = setTimeout(() => { void benchmarks.load(state.groups, false) }, REPOLL_MS)
    return () => { clearTimeout(timer) }
  }, [benchmarks, data.value, state.groups])

  const profiles = useMemo(() => new Map((data.value?.profiles ?? []).map(profile =>
    [rowKey(profile.provider, profile.model), profile])), [data.value])
  const currentKey = state.current === null ? null : rowKey(state.current.provider, state.current.model)

  const axesOf = (key: string, effort: string | undefined): BenchmarkAxes | undefined => {
    const profile = profiles.get(key)
    return profile === undefined ? undefined : variantFor(profile, effort)?.axes
  }

  const rows: Row[] = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const matching = state.groups
      .filter(group => provider === null || group.id === provider)
      .flatMap(group => group.models.map(model => ({ key: rowKey(group.id, model.id), group, model })))
      .filter(row => words.every(word => `${row.model.name} ${row.model.id} ${row.group.name}`.toLowerCase().includes(word)))
    if (sort === null) return matching
    const score = (row: Row) => {
      const profile = profiles.get(row.key)
      return (profile === undefined ? undefined : variantFor(profile, undefined)?.axes[sort]?.score) ?? -1
    }
    return [...matching].sort((a, b) => score(b) - score(a))
  }, [state.groups, provider, query, sort, profiles])

  const inspected = rows.find(row => row.key === cursor) ?? rows.find(row => row.key === currentKey) ?? rows[0]

  useLayoutEffect(() => {
    const node = listRef.current?.querySelector<HTMLElement>('[data-inspected="true"]')
    setGlider(node === null || node === undefined
      ? { opacity: 0 }
      : { opacity: 1, height: node.offsetHeight, transform: `translateY(${node.offsetTop}px)` })
  }, [inspected?.key, rows])

  const inspect = (key: string): void => {
    if (key === inspected?.key) return
    setCursor(key)
    setPreview(undefined)
  }

  const selectionFor = (row: Row): ModelSelection => {
    const effort = (row.key === inspected?.key ? preview : undefined)
      ?? (row.key === currentKey ? state.current?.reasoningEffort : undefined)
      ?? row.model.reasoning?.defaultEffort
    return { provider: row.group.id, model: row.model.id, ...effort === undefined ? {} : { reasoningEffort: effort } }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      event.stopPropagation()
      if (rows.length === 0) return
      const at = rows.findIndex(row => row.key === inspected?.key)
      const next = rows[(at + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]
      if (next === undefined) return
      inspect(next.key)
      listRef.current?.querySelector(`[data-key="${CSS.escape(next.key)}"]`)?.scrollIntoView({ block: 'nearest' })
      return
    }
    if (event.key === 'Enter' && event.target === searchRef.current && inspected !== undefined && !busy) {
      event.preventDefault()
      choose(selectionFor(inspected))
    }
  }

  const labels: Record<RadarAxis, string> = {
    reasoning: t('inspector.axis.reasoning'),
    code: t('inspector.axis.code'),
    speed: t('inspector.axis.speed'),
    economy: t('inspector.axis.economy'),
    context: t('inspector.axis.context'),
  }

  const option = (row: Row, index: number) => {
    const selected = row.key === currentKey
    const profile = profiles.get(row.key)
    const sorted = sort === null || profile === undefined ? undefined : variantFor(profile, undefined)?.axes[sort]
    return (
      <button
        type="button"
        role="option"
        aria-selected={selected}
        data-inspected={row.key === inspected?.key}
        data-key={row.key}
        key={row.key}
        className={css.row}
        style={{ animationDelay: `${Math.min(index, 12) * 18}ms` }}
        disabled={busy}
        onMouseMove={() => { inspect(row.key) }}
        onFocus={() => { inspect(row.key) }}
        onClick={() => { choose(selectionFor(row)) }}
      >
        <span className={css.badge} aria-hidden="true">{initials(row)}</span>
        <span className={css.rowCopy}>
          <span className={css.rowName}>{row.model.name}</span>
          <span className={css.rowId}>{row.model.id}</span>
        </span>
        {sorted !== undefined && sort !== null && <span className={css.rowValue}>{formatAxis(sort, sorted, t)}</span>}
        {profile !== undefined && <span className={css.dataDot} title={t('inspector.hasData')} />}
        <span className={css.check}>{selected ? <IconCheckOutline16 /> : null}</span>
      </button>
    )
  }

  const detail = () => {
    if (inspected === undefined) return <p className={css.note}>{t('empty.models')}</p>
    const profile = profiles.get(inspected.key)
    const isCurrent = inspected.key === currentKey
    const efforts = inspected.model.reasoning?.efforts ?? []
    const effort = preview
      ?? (isCurrent ? state.current?.reasoningEffort : undefined)
      ?? inspected.model.reasoning?.defaultEffort
    const variant = profile === undefined ? undefined : variantFor(profile, effort)
    const reference = isCurrent || currentKey === null
      ? undefined
      : axesOf(currentKey, state.current?.reasoningEffort)
    const sources = variant === undefined
      ? []
      : [...new Set(RADAR_AXES.flatMap(key => variant.axes[key]?.source ?? []))].map(source => SOURCE_NAMES[source])
    return (
      <div className={css.detailBody} key={inspected.key}>
        <div className={css.head}>
          <span className={clsx(css.badge, css.badgeLarge)} aria-hidden="true">{initials(inspected)}</span>
          <div className={css.headCopy}>
            <h3 className={css.title}>{inspected.model.name}</h3>
            <p className={css.subtitle}>{inspected.group.name} · {inspected.model.id}</p>
          </div>
        </div>
        {efforts.length > 0 && (
          <div className={css.efforts} role="group" aria-label={t('menu.effort')}>
            {efforts.map(level => (
              <button
                type="button"
                key={level.id}
                className={css.effort}
                aria-pressed={effort === level.id}
                disabled={busy}
                onClick={() => {
                  setCursor(inspected.key)
                  setPreview(level.id)
                  if (isCurrent) applyEffort(level.id)
                }}
              >
                {level.name}
              </button>
            ))}
          </div>
        )}
        {inspected.model.description !== undefined && <p className={css.description}>{inspected.model.description}</p>}
        {variant === undefined
          ? <p className={css.note}>{data.status === 'loading' && data.value === null ? t('inspector.loading') : t('inspector.noData')}</p>
          : (
            <>
              <ModelRadar
                axes={variant.axes}
                reference={reference}
                labels={labels}
                missing={t('inspector.missing')}
                summary={RADAR_AXES.map((key) => {
                  const axis = variant.axes[key]
                  return `${labels[key]}: ${axis === undefined ? t('inspector.missing') : formatAxis(key, axis, t)}`
                }).join(', ')}
              />
              <dl className={css.stats}>
                {RADAR_AXES.map((key) => {
                  const axis = variant.axes[key]
                  const other = reference?.[key]
                  // Percentiles of different catalogs are not comparable.
                  const delta = axis === undefined || other === undefined || axis.source !== other.source
                    ? 0
                    : Math.round((axis.score - other.score) * 100)
                  return (
                    <div className={css.stat} key={key}>
                      <dt>{labels[key]}</dt>
                      <dd>
                        {axis === undefined ? <span className={css.absent}>{t('inspector.missing')}</span> : formatAxis(key, axis, t)}
                        {delta !== 0 && (
                          <span className={delta > 0 ? css.better : css.worse} title={t('inspector.delta')}>
                            {delta > 0 ? `▲${delta}` : `▼${-delta}`}
                          </span>
                        )}
                      </dd>
                      <span className={css.meter}><i style={{ transform: `scaleX(${axis?.score ?? 0})` }} /></span>
                    </div>
                  )
                })}
              </dl>
              <p className={css.provenance}>
                {t('inspector.linked', { name: variant.label, sources: sources.join(' · ') })}
                {profile?.match === 'undated' ? ` ${t('inspector.undated')}` : ''}
              </p>
            </>
          )}
        {isCurrent
          ? <p className={css.inUse}>{t('inspector.inUse')}</p>
          : <button type="button" className={css.use} disabled={busy} onClick={() => { choose(selectionFor(inspected)) }}>{t('inspector.use')}</button>}
      </div>
    )
  }

  const source = data.value?.artificialAnalysis
  const fetchedAt = source?.fetchedAt ?? data.value?.openRouter.fetchedAt
  const problem = data.error ?? source?.message ?? data.value?.openRouter.message ?? data.value?.benchLm.message

  return (
    <div
      ref={panelRef}
      id={id}
      className={css.panel}
      style={style}
      role="dialog"
      aria-label={t('menu.aria')}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <div className={css.browse}>
        <input
          ref={searchRef}
          className={css.search}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-label={t('inspector.search')}
          placeholder={t('inspector.search')}
          value={query}
          onChange={(event) => { setQuery(event.target.value); setCursor(null) }}
        />
        {state.groups.length > 1 && (
          <div className={css.chips} role="group" aria-label={t('inspector.providers')}>
            <button type="button" className={css.chip} aria-pressed={provider === null} onClick={() => { setProvider(null) }}>{t('inspector.all')}</button>
            {state.groups.map(group => (
              <button type="button" className={css.chip} key={group.id} aria-pressed={provider === group.id} onClick={() => { setProvider(group.id) }}>{group.name}</button>
            ))}
          </div>
        )}
        <div className={css.chips} role="group" aria-label={t('inspector.sort')}>
          <button type="button" className={css.chip} aria-pressed={sort === null} onClick={() => { setSort(null) }}>{t('inspector.sort.catalog')}</button>
          {RADAR_AXES.map(key => (
            <button type="button" className={css.chip} key={key} aria-pressed={sort === key} onClick={() => { setSort(key) }}>{labels[key]}</button>
          ))}
        </div>
        {state.failures.map(failure => (
          <p className={css.problem} key={failure.id}>{t('warning.groupLoad', { name: failure.name, message: failure.message })}</p>
        ))}
        <div className={clsx(css.list, 'scrollable')} ref={listRef} id={listId} role="listbox" data-surface="inline" aria-label={t('menu.model')}>
          <span className={css.glider} style={glider} aria-hidden="true" />
          {sort !== null
            ? rows.map(option)
            : state.groups.map((group) => {
              const members = rows.filter(row => row.group.id === group.id)
              return members.length === 0 ? null : (
                <div role="group" aria-label={group.name} key={group.id} className={css.group}>
                  <div className={css.groupTitle}>{group.name}</div>
                  {members.map(option)}
                </div>
              )
            })}
          {rows.length === 0 && <p className={css.note}>{state.status === 'loading' ? t('status.loading') : t('inspector.noMatch')}</p>}
        </div>
      </div>
      <div className={clsx(css.detail, 'scrollable')}>{detail()}</div>
      <div className={css.foot}>
        <span className={css.footCopy}>
          {t('inspector.attribution')}
          {fetchedAt === undefined ? '' : ` · ${t('inspector.updated', { date: new Date(fetchedAt).toLocaleDateString() })}`}
          {problem === undefined ? '' : ` · ${t('inspector.problem', { message: problem })}`}
        </span>
        {data.value !== null && !data.value.keyConfigured && (
          <form
            className={css.keyForm}
            onSubmit={(event) => {
              event.preventDefault()
              if (keyDraft.trim() === '') return
              void benchmarks.saveKey(keyDraft.trim(), state.groups).then((saved) => { if (saved) setKeyDraft('') })
            }}
          >
            <input
              className={css.keyInput}
              type="password"
              autoComplete="off"
              aria-label={t('inspector.key')}
              placeholder={t('inspector.key')}
              value={keyDraft}
              onChange={(event) => { setKeyDraft(event.target.value) }}
            />
            <button type="submit" className={css.chip}>{t('inspector.key.save')}</button>
          </form>
        )}
        <button type="button" className={css.chip} disabled={data.status === 'loading'} onClick={() => { void benchmarks.load(state.groups, true) }}>
          {data.status === 'loading' ? t('inspector.loading') : t('action.reload')}
        </button>
      </div>
    </div>
  )
}
