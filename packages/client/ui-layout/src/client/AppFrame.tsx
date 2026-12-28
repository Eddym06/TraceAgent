/**
 * Three-column shell frame, registered into the built-in 'root' slot (the web
 * shell renders only 'root'). Owns the grid tracks (sidebar | center |
 * rightbar), the drag handles (pointer capture + rAF throttle), the column
 * solve (columns.ts), and the child-slot render decisions: the sidebar slot
 * receives live parameters from that solve. The root-scoped main slot selects
 * the Conversation or a global panel. Each column occupant owns its Session
 * binding and reports the geometry it needs.
 *
 * The right column is a track, not a box: its occupant draws its panel anchored
 * to the frame's right edge at the resolved normal width, and the
 * track only decides whether the centre makes room for it. The occupant reports
 * shown/track/fullscreen through `ctx.layout`; fullscreen keeps the reported
 * track but hides the outer resize handle. Everything arrives through the framework
 * shares — zero cordis or framework imports, zero self-made hooks.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type {
  PropsLocale, PropsRenderSlots, PropsRuntime, PropsStore,
} from '@eddym06/traceagent-client-ui-slots'
import { computeColumns, isMobilePresentation, RIGHTBAR_DEFAULT_RATIO, SIDEBAR_AUTO_COLLAPSE, SIDEBAR_DEFAULT } from './columns.ts'
import { LiquidGlassDefs } from './LiquidGlassDefs.tsx'
import { DocumentTitle } from './DocumentTitle.tsx'
import type { createLayoutStore } from './stores.ts'
import css from './AppFrame.module.css'

/** Full composed props: runtime share + child-slot render share + store share. */
export type AppFrameProps =
  & PropsRuntime<'root'>
  & PropsRenderSlots<'sidebar' | 'main' | 'rightbar' | 'shell.overlay'>
  & PropsStore<ReturnType<typeof createLayoutStore>>
  & PropsLocale<'common'>

/** Center column grid item (session-body building block). */
function CenterColumn(props: { children?: ReactNode }) {
  return <main className={css.centerCol}>{props.children}</main>
}

/**
 * The phone's top bar with the sessions-menu button. On the conversation the session header carries the title, so
 * the bar floats over the header's left edge (`data-overlay`) instead of taking a row; other panels keep the row.
 * It owns the active-panel subscription so a panel change re-renders only this bar.
 */
function MobileBar({ usePanelInfo, label, onMenu }: Pick<PropsRuntime<'root'>, 'usePanelInfo'> & { label: string; onMenu: () => void }) {
  const overConversation = usePanelInfo(info => (info.activePanelId ?? 'conversation') === 'conversation')
  return (
    <div className={css.mobileBar} data-overlay={overConversation || undefined}>
      <button type="button" className={css.mobileBarButton} aria-label={label} onClick={onMenu}>
        <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true">
          <path
            d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </button>
    </div>
  )
}

/** Subscribe to the main key without subscribing the column frame to each panel id. */
function MainPanel({ usePanelInfo, renderSlot }: Pick<PropsRuntime<'root'>, 'usePanelInfo'> & PropsRenderSlots<'main'>) {
  const panelId = usePanelInfo(info => info.activePanelId)
  return renderSlot('main', {}, { entryKey: panelId ?? 'conversation' })
}

/**
 * Right column grid item. Zero-width unless the occupant asked for a track; the
 * occupant's panel is positioned against the column's right edge, which never
 * moves, so it can hang over the centre when there is no track.
 */
function RightbarColumn(props: { children?: ReactNode }) {
  return <div className={css.rightbarCol} data-rightbar-col>{props.children}</div>
}

/**
 * One drag handle: pointer capture, rAF-throttled dx reports against the drag-start origin.
 * `side` keys the hover-reveal CSS to the owning column.
 */
function DragHandle(props: { side: 'sidebar' | 'rightbar'; left: number; onStart: () => void; onDrag: (dx: number) => void; onEnd: () => void }) {
  const [dragging, setDragging] = useState(false)
  const origin = useRef(0)
  const latest = useRef(0)
  const frame = useRef<number | null>(null)
  const capture = useRef<{ element: HTMLDivElement; id: number } | null>(null)
  const callbacks = useRef({ onStart: props.onStart, onDrag: props.onDrag, onEnd: props.onEnd })
  callbacks.current = { onStart: props.onStart, onDrag: props.onDrag, onEnd: props.onEnd }

  const endDrag = useCallback(() => {
    const active = capture.current
    if (active === null) return
    capture.current = null
    if (frame.current !== null) { cancelAnimationFrame(frame.current); frame.current = null }
    if (active.element.hasPointerCapture(active.id)) active.element.releasePointerCapture(active.id)
    setDragging(false)
    callbacks.current.onEnd()
  }, [])
  useEffect(() => endDrag, [endDrag])

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || capture.current !== null) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    capture.current = { element: e.currentTarget, id: e.pointerId }
    origin.current = e.clientX
    latest.current = e.clientX
    callbacks.current.onStart()
    setDragging(true)
  }, [])
  const onPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (capture.current?.id !== e.pointerId) return
    latest.current = e.clientX
    frame.current ??= requestAnimationFrame(() => {
      frame.current = null
      callbacks.current.onDrag(latest.current - origin.current)
    })
  }, [])
  const onPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (capture.current?.id !== e.pointerId) return
    callbacks.current.onDrag(e.clientX - origin.current)
    endDrag()
  }, [endDrag])
  const onPointerCancel = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (capture.current?.id === e.pointerId) endDrag()
  }, [endDrag])

  return (
    <div
      className={css.handle}
      style={{ left: props.left }}
      data-side={props.side}
      data-dragging={dragging || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onPointerCancel}
    />
  )
}

/** The three-column frame (see module doc). */
export function AppFrame({
  useStore,
  useSessions,
  usePanelInfo,
  actions,
  renderSlot,
  t,
}: AppFrameProps) {
  const layoutInfo = useStore(state => state.layoutInfo)
  const frameRef = useRef<HTMLDivElement | null>(null)
  const viewport = layoutInfo.viewportWidth
  // Phones get the single-column presentation: width decides by default, and
  // `?view=mobile|desktop` pins it for tests and operators.
  const mobile = isMobilePresentation(viewport, typeof window === 'undefined' ? '' : window.location.search)

  // Panels outside this package declare their own mobile presentation, so the
  // chosen one is published where their stylesheets can read it.
  useEffect(() => {
    const root = document.documentElement
    root.dataset.presentation = mobile ? 'mobile' : 'desktop'
    return () => { delete root.dataset.presentation }
  }, [mobile])

  // Both mobile engines open the keyboard without resizing the layout viewport,
  // so the frame follows the visual one; otherwise the composer sits behind the
  // keys. The property is only written in the mobile presentation.
  useEffect(() => {
    if (!mobile) return
    const viewportMetrics = window.visualViewport
    /* v8 ignore next -- jsdom and engines without visualViewport fall back to the layout viewport. */
    if (!viewportMetrics) return
    const root = document.documentElement
    const sync = (): void => {
      root.style.setProperty('--ta-visual-height', `${viewportMetrics.height}px`)
    }
    sync()
    viewportMetrics.addEventListener('resize', sync)
    viewportMetrics.addEventListener('scroll', sync)
    return () => {
      viewportMetrics.removeEventListener('resize', sync)
      viewportMetrics.removeEventListener('scroll', sync)
      root.style.removeProperty('--ta-visual-height')
    }
  }, [mobile])

  // Track the frame's own box (not the window): rAF-throttled ResizeObserver.
  useLayoutEffect(() => {
    const el = frameRef.current
    /* v8 ignore next -- the ref is always attached by effect time: the frame div renders unconditionally. */
    if (el === null) return
    let raf: number | null = null
    let disposed = false
    const measure = () => {
      const width = el.getBoundingClientRect().width
      if (width > 0) actions.setViewportWidth(width)
    }
    measure()
    const observer = new ResizeObserver(() => {
      if (disposed) return
      raf ??= requestAnimationFrame(() => {
        raf = null
        measure()
      })
    })
    observer.observe(el)
    return () => {
      disposed = true
      observer.disconnect()
      if (raf !== null) cancelAnimationFrame(raf)
    }
  }, [actions])

  const narrow = viewport < SIDEBAR_AUTO_COLLAPSE
  const sidebarCollapsed = narrow ? !layoutInfo.narrowExpanded : layoutInfo.sidebar === 0
  const sidebarPreference = sidebarCollapsed
    ? 0
    : layoutInfo.sidebar === 0 ? SIDEBAR_DEFAULT : layoutInfo.sidebar
  const rightbarPreference = layoutInfo.rightbar ?? viewport * RIGHTBAR_DEFAULT_RATIO
  // Opening on a narrow frame collapses the left sidebar. Eligibility must
  // include that space before the occupant's first shown report arrives.
  const normal = computeColumns(viewport, !layoutInfo.rightbarShown && narrow ? 0 : sidebarPreference, rightbarPreference)
  const cols = computeColumns(viewport, sidebarPreference, layoutInfo.rightbarTrack ? rightbarPreference : 0)
  const colsRef = useRef(cols)
  colsRef.current = cols
  const rightbarWidth = useRef(normal.rightbar)
  rightbarWidth.current = normal.rightbar

  // The drag base is the rendered width captured at drag start (grabbing a
  // concession-clamped panel must not jump back to the stored preference);
  // it stays frozen for the whole gesture so dx deltas do not compound.
  const sidebarBase = useRef(0)
  const rightbarBase = useRef(0)
  // Track-level transitions pause for the whole gesture: eased tracks would
  // detach the column edge from the pointer (AppFrame.module.css).
  const [dragging, setDragging] = useState(false)
  const onDragEnd = useCallback(() => { setDragging(false) }, [])
  const onSidebarStart = useCallback(() => { sidebarBase.current = colsRef.current.sidebar; setDragging(true) }, [])
  const onSidebarDrag = useCallback((dx: number) => {
    actions.setSidebar(sidebarBase.current + dx)
  }, [actions])
  const onRightbarStart = useCallback(() => { rightbarBase.current = rightbarWidth.current; setDragging(true) }, [])
  const onRightbarDrag = useCallback((dx: number) => {
    actions.setRightbar(rightbarBase.current - dx)
  }, [actions])
  const productTitle = process.env.TA_CLIENT_TITLE ?? t('brand.localBuild')
  const mobileDrawerWidth = Math.min(272, Math.floor(viewport * 0.74))
  const sidebar = useMemo(() => renderSlot('sidebar', mobile
    ? { collapsed: false, width: mobileDrawerWidth }
    : { collapsed: sidebarCollapsed, width: cols.sidebar }), [renderSlot, mobile, mobileDrawerWidth, sidebarCollapsed, cols.sidebar])
  const main = useMemo(() => (
    <MainPanel usePanelInfo={usePanelInfo} renderSlot={renderSlot} />
  ), [usePanelInfo, renderSlot])
  const overlays = useMemo(() => renderSlot('shell.overlay', {}), [renderSlot])

  // Android's back gesture belongs to the overlay it would dismiss: with no
  // history entry the installed window closes mid-session instead. The entry is
  // pushed only while something is open, and dropped again when that overlay
  // closes from the UI.
  const drawerOpen = mobile && layoutInfo.narrowExpanded
  const sheetOpen = mobile && layoutInfo.rightbarShown
  const overlayOpen = drawerOpen || sheetOpen
  const overlaysRef = useRef({ drawer: false, sheet: false })
  overlaysRef.current = { drawer: drawerOpen, sheet: sheetOpen }
  useEffect(() => {
    if (!overlayOpen) return
    window.history.pushState({ ...window.history.state, traceagentOverlay: true }, '')
    const onPop = (): void => {
      const current = overlaysRef.current
      if (current.sheet) actions.closeRightbar()
      if (current.drawer) actions.toggleSidebar()
    }
    window.addEventListener('popstate', onPop)
    return () => {
      window.removeEventListener('popstate', onPop)
      const state = window.history.state as { traceagentOverlay?: boolean } | null
      if (state?.traceagentOverlay === true) window.history.back()
    }
  }, [overlayOpen, actions])

  return (
    <div
      ref={frameRef}
      className={css.frame}
      style={{
        gridTemplateColumns: mobile
          ? 'minmax(0, 1fr)'
          : `${cols.sidebar}px minmax(0, 1fr) ${cols.rightbar}px`,
      }}
      data-mobile={mobile || undefined}
      data-drawer-open={mobile && layoutInfo.narrowExpanded || undefined}
      data-sidebar-collapsed={sidebarCollapsed || undefined}
      data-sidebar-changed={layoutInfo.sidebar !== SIDEBAR_DEFAULT || undefined}
      data-rightbar-collapsed={cols.rightbar === 0 || undefined}
      data-rightbar-fullscreen={layoutInfo.rightbarFullscreen || undefined}
      data-rightbar-instant={layoutInfo.rightbarInstant || undefined}
      data-dragging={dragging || undefined}
    >
      {/* The refraction filter needs a blurred backdrop every frame; phones draw flat surfaces instead. */}
      {!mobile && <LiquidGlassDefs />}
      <DocumentTitle
        productTitle={productTitle}
        useSessions={useSessions}
        usePanelInfo={usePanelInfo}
      />
      {mobile
        ? (
          <>
            {layoutInfo.narrowExpanded && (
              <button
                type="button"
                className={css.mobileScrim}
                aria-label={t('close')}
                onClick={() => { actions.toggleSidebar() }}
              />
            )}
            {/* Closed, the drawer is only translated off screen; `inert` keeps its buttons out of the tab order and screen readers. */}
            <div
              className={css.mobileDrawer}
              {...(drawerOpen ? {} : { inert: '' })}
              onClick={(event) => {
                const target = event.target as HTMLElement
                // React also delivers clicks from dialogs the sidebar portals elsewhere; only a tap inside the drawer closes it.
                if (event.currentTarget.contains(target) && target.closest('button, [role="treeitem"], a') !== null) actions.toggleSidebar()
              }}
            >
              {sidebar}
            </div>
            <MobileBar usePanelInfo={usePanelInfo} label={t('sessions')} onMenu={() => { actions.toggleSidebar() }} />
            <CenterColumn>{main}</CenterColumn>
            {/* The sheet keeps the same slot: the panel is fixed to the
                viewport here, so its column neither takes a track nor a row. */}
            <RightbarColumn>
              {renderSlot('rightbar', { width: normal.rightbar, viewportWidth: viewport, canShow: normal.rightbar > 0 })}
            </RightbarColumn>
          </>
        )
        : (
          <>
            <div className={css.sidebarCol}>
              {sidebar}
            </div>
            <>
              <CenterColumn>{main}</CenterColumn>
              <RightbarColumn>
                {renderSlot('rightbar', { width: normal.rightbar, viewportWidth: viewport, canShow: normal.rightbar > 0 })}
              </RightbarColumn>
            </>
            {/* The collapsed rail is fixed-width: no resize handle while closed. */}
            {!sidebarCollapsed && <DragHandle side="sidebar" left={cols.sidebar} onStart={onSidebarStart} onDrag={onSidebarDrag} onEnd={onDragEnd} />}
            {layoutInfo.rightbarShown && !layoutInfo.rightbarFullscreen && normal.rightbar > 0 && (
              <DragHandle side="rightbar" left={viewport - normal.rightbar} onStart={onRightbarStart} onDrag={onRightbarDrag} onEnd={onDragEnd} />
            )}
          </>
        )}
      <div className={css.overlayLayer} data-shell-overlay>
        {overlays}
      </div>
    </div>
  )
}
