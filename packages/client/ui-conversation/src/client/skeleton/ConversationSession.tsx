/** Strict per-session header/body content inserted into the resident conversation layout. */

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import clsx from 'clsx'
import type { SessionListState, SessionSummary } from '@eddym06/traceagent-api-session-controller/client'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type {
  ConversationSessionHeaderSlotProps, ConversationSessionSlotProps,
} from '../contract/slots.ts'
import { conversationPhase } from '../contract/snapshot.ts'
import { resolveActiveView } from '../view-selection.ts'
import { useMobilePresentation } from '@eddym06/traceagent-client-ui-primitives'
import { MobileHeader } from '../mobile/MobileHeader.tsx'
import { ReachBanner } from '../mobile/ReachBanner.tsx'
import { StatusStrip } from '../mobile/StatusStrip.tsx'
import { statusView } from '../mobile/status.ts'
import { parseSessionDeepLink } from './session-deep-link.ts'
import css from './ConversationRoot.module.css'

/** Full props composed from the strict session body contract. */
export type ConversationSessionProps = ConversationSessionSlotProps

/** Full props composed from the strict session header contract. */
export type ConversationSessionHeaderProps = ConversationSessionHeaderSlotProps

interface Breadcrumb {
  readonly id: SessionId
  readonly displayTitle: string
  readonly subagent: boolean
}

function deriveAncestry(list: SessionListState, id: SessionId): readonly Breadcrumb[] {
  const chain: Breadcrumb[] = []
  const seen = new Set<SessionId>()
  let cursor: SessionId | undefined = id
  while (cursor !== undefined) {
    if (seen.has(cursor)) break
    seen.add(cursor)
    const summary: SessionSummary | undefined = list.byId[cursor]
    if (summary === undefined) break
    chain.unshift({
      id: summary.id,
      displayTitle: summary.displayTitle,
      subagent: summary.origin === 'subagent',
    })
    if (summary.origin !== 'subagent') break
    cursor = summary.parentId
  }
  return chain
}

/** Epoch milliseconds the current run was first observed, kept across renders; undefined while idle. */
function useRunningSince(running: boolean): number | undefined {
  const [since, setSince] = useState<number | undefined>(undefined)
  useEffect(() => { setSince(running ? Date.now() : undefined) }, [running])
  return since
}

function equalBreadcrumbs(left: readonly Breadcrumb[], right: readonly Breadcrumb[]): boolean {
  return left.length === right.length
    && left.every((item, index) => {
      const other = right.at(index)
      return other !== undefined && item.id === other.id && item.displayTitle === other.displayTitle
    })
}

/**
 * Renders Session header chrome above the resident conversation scrollport.
 * @param props - Strict Session store, view ledger, navigation, render, and locale shares.
 * @returns the hidden blank-session header or visible title and tabs.
 */
export function ConversationSessionHeader({
  sessionId, useSession, useSessions, useConversation, useConversationViews, useStore, useConnectionState,
  useSessionPendingInteraction, useProjection, renderSlot, open, selectView, stop, t,
}: ConversationSessionHeaderProps) {
  const mobile = useMobilePresentation()
  const connection = useConnectionState(state => state)
  const running = useSession(s => s.running)
  // The agent works on while an EnvyClock form is open, so the strip keeps telling what it does.
  const pending = useSessionPendingInteraction((snapshot) => {
    const interaction = snapshot.get(sessionId)
    return interaction !== undefined && interaction.kind !== 'envyclock'
  })
  const todos = useProjection('todos')
  const runningSince = useRunningSince(running)
  const tabs = useConversationViews(value => value)
  const selectedId = useStore(s => s.view)
  const active = resolveActiveView(tabs, selectedId)
  const ancestry = useSessions(s => deriveAncestry(s, sessionId), equalBreadcrumbs)
  const session = useSession(s => s)
  const conversation = useConversation(s => s)
  const hideChrome = session.blank && conversationPhase(session, conversation) === 'blank'

  if (mobile && !hideChrome) {
    const status = statusView(running, pending, todos ?? undefined)
    const headline = 'key' in status.headline ? t(status.headline.key) : status.headline.text
    return (
      <header className={css.header} data-mobile-supervisor>
        <MobileHeader
          title={ancestry.at(-1)?.displayTitle ?? sessionId}
          connection={connection}
          running={running}
          trailing={renderSlot('conversation.session.header.mobile', {})}
          t={t}
        />
        <ReachBanner connection={connection} t={t} />
        <StatusStrip
          state={status.state}
          headline={headline}
          detail={status.step === undefined ? '' : t('mobile.status.step', status.step)}
          progress={status.progress}
          startedAt={runningSince}
          stopLabel={t('mobile.status.stop')}
          onStop={stop}
        />
      </header>
    )
  }

  return (
    <header
      className={clsx(css.header, hideChrome && css.headerHidden)}
      aria-hidden={hideChrome || undefined}
    >
      {!hideChrome && (
        <>
          <div className={css.titleRow}>
            <div className={css.titleCluster}>
              <nav className={css.crumbs} aria-label={t('session.hierarchy')}>
                {ancestry.map((summary, index) => {
                  const last = index === ancestry.length - 1
                  const title = (
                    <button
                      type="button"
                      className={clsx(
                        css.crumb,
                        summary.subagent && css.crumbSubagent,
                        last && css.crumbCurrent,
                      )}
                      disabled={last}
                      onClick={() => { open(summary.id) }}
                    >
                      {summary.displayTitle}
                    </button>
                  )
                  const lineage = last || summary.subagent
                  const lineageOwner = {
                    lineageSessionId: summary.id,
                    displayTitle: summary.displayTitle,
                    ...last ? {} : { openTitle: () => { open(summary.id) } },
                  }
                  return (
                    <span key={summary.id} className={css.crumbSeg}>
                      {index > 0 && <span className={css.crumbSep}>/</span>}
                      {lineage
                        ? summary.subagent
                          ? renderSlot(
                            'conversation.session.header.lineage',
                            lineageOwner,
                            { fallback: title },
                          )
                          : (
                            <>
                              {title}
                              {renderSlot(
                                'conversation.session.header.lineage',
                                lineageOwner,
                                { fallback: null },
                              )}
                            </>
                          )
                        : title}
                    </span>
                  )
                })}
                {ancestry.length === 0 && <span className={css.crumbCurrent}>{sessionId}</span>}
              </nav>
              <div className={css.headerActions}>
                {renderSlot('conversation.session.header.actions', {})}
              </div>
            </div>
            <div className={css.headerUtilities}>
              {renderSlot('conversation.session.header.utilities', {})}
            </div>
            <div className={css.headerCorner} data-conversation-header-corner="">
              {renderSlot('conversation.session.header.corner', {})}
            </div>
          </div>
          {tabs.length > 1 && (
            <div className={css.tabs} role="tablist">
              {/* One pill slides under the selected view; the labels only change colour. */}
              <span
                className={css.tabThumb}
                aria-hidden="true"
                style={{ '--tab-count': tabs.length, '--tab-index': Math.max(0, tabs.findIndex(viewTab => viewTab.id === active?.id)) } as CSSProperties}
              />
              {tabs.map(viewTab => (
                <button
                  key={viewTab.id}
                  type="button"
                  role="tab"
                  aria-selected={viewTab.id === active?.id}
                  className={clsx(css.tab, viewTab.id === active?.id && css.tabActive)}
                  onClick={() => { selectView(viewTab.id) }}
                >
                  {viewTab.label}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </header>
  )
}

/**
 * Renders the active Session view inside the resident scrollport and keeps
 * the input draft mirrored while blank Hero chrome is visible.
 * @param props - Strict Session input/store, view ledger, and render shares.
 * @returns the active view area, or null while the Session remains blank.
 */
export function ConversationSession({
  sessionId, useSession, useConversation, useConversationViews, useInput, inputActions, useStore, actions,
  renderSlot, bindDraftMirror, openView,
}: ConversationSessionProps) {
  const tabs = useConversationViews(value => value)
  const selectedId = useStore(s => s.view)
  const active = resolveActiveView(tabs, selectedId)
  const session = useSession(s => s)
  const conversation = useConversation(s => s)
  const inputState = useInput(s => s)
  const storedDraft = useStore(s => s.draft)
  const viewRequest = useStore(s => s.viewRequest ?? null)
  const areaRef = useRef<HTMLDivElement | null>(null)
  const shownView = useRef(active?.id)
  const consumedTurnHashRef = useRef<string | null>(null)
  const blank = session.blank && conversationPhase(session, conversation) === 'blank'

  // Deep links carrying `/t/<n>` address the Chat view with a one-shot turn focus request.
  useEffect(() => {
    const syncTurnLink = (): void => {
      if (blank) return
      const hash = window.location.hash
      const link = parseSessionDeepLink(hash)
      if (link === undefined || link.sessionId !== sessionId || link.turn === undefined) {
        consumedTurnHashRef.current = null
        return
      }
      if (consumedTurnHashRef.current === hash) return
      consumedTurnHashRef.current = hash
      openView('chat', `turn:${link.turn}`)
    }
    syncTurnLink()
    window.addEventListener('hashchange', syncTurnLink)
    return () => { window.removeEventListener('hashchange', syncTurnLink) }
  }, [sessionId, blank, openView])

  // Switching views fades the new one in and lets it rise into place. The view
  // area stays mounted (its scrollport and state are resident), so this is a
  // transition on the container, not a remount; it is skipped for reduced motion.
  useEffect(() => {
    if (shownView.current === active?.id) return
    shownView.current = active?.id
    const area = areaRef.current
    if (area === null || typeof area.animate !== 'function') return
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return
    area.animate(
      [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
      { duration: 340, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    )
  }, [active?.id])

  useEffect(() => {
    if (inputState.draft === '' && storedDraft !== '') inputActions.setDraft(storedDraft)
    const unmirror = bindDraftMirror(actions.setDraft)
    return () => { unmirror() }
    // Mount-only (deps pinned to inputActions): later store writes come from
    // the machine mirror, not this seed effect.
  }, [inputActions])

  if (blank) return null
  return (
    <div ref={areaRef} className={css.viewArea}>
      {active !== undefined && renderSlot('conversation.view', {
        viewRequest,
        openView,
        completeViewRequest: actions.completeViewRequest,
      }, { only: active.id })}
    </div>
  )
}
