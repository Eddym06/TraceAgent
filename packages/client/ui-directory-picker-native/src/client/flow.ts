/**
 * The native picking occupant (package-internal; the `./client` surface
 * exposes only the Loader exports). Same-package tests exercise it directly
 * through this module.
 */
import { createElement, useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
// Type-only: the owner contract of the directory-flow holes.
import type { DirectoryFlowOwnerProps } from '@eddym06/traceagent-client-ui-workspace/client'
import type { PropsLocale } from '@eddym06/traceagent-client-ui-slots'
import type { NS } from './locales.ts'

/** Delay before showing the non-blocking Cancel / Retry pill when the OS picker has not returned. */
const SLOW_PICK_NOTICE_MS = 2_500

/** Injected face: the wire call the flow drives (bound in apply's closure). */
export interface NativeFlowInjected {
  /** Ask the local Host to open its native single-directory chooser; aborting closes it. */
  pick: (signal: AbortSignal) => Promise<string | null>
}

/**
 * Flow occupant: each rising `open` edge runs one pick and reports one outcome;
 * the ref arms once per open so re-renders (and an adoption keeping `open`
 * true while `busy`) never launch a second chooser. If the OS picker stays
 * open or hidden past {@link SLOW_PICK_NOTICE_MS}, a floating bar offers Retry
 * and Cancel so the button never deadlocks.
 * @param props - owner conversation plus the injected pick call.
 * @returns nothing while closed or fast; a floating Cancel/Retry notice if slow.
 */
export function NativeDirectoryFlow(
  props: DirectoryFlowOwnerProps & NativeFlowInjected & PropsLocale<typeof NS>,
): ReactElement | null {
  const { open, busy, pick, t } = props
  const armed = useRef(false)
  const requestId = useRef(0)
  const [attempt, setAttempt] = useState(0)
  const [slowPending, setSlowPending] = useState(false)
  // Callbacks ride a ref so the settled pick reports through the owner's
  // latest handlers, not the ones captured when the chooser opened.
  const outcome = useRef(props)
  outcome.current = props
  const alive = useRef(true)
  // Aborting is what closes the chooser on the Host; forgetting the request leaves its window open.
  const chooser = useRef<AbortController | null>(null)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      chooser.current?.abort()
    }
  }, [])

  useEffect(() => {
    if (!open) {
      armed.current = false
      requestId.current += 1
      chooser.current?.abort()
      setSlowPending(false)
      return
    }
    if (armed.current) return
    armed.current = true
    const id = ++requestId.current
    setSlowPending(false)
    const timer = window.setTimeout(() => {
      if (alive.current && id === requestId.current) setSlowPending(true)
    }, SLOW_PICK_NOTICE_MS)
    chooser.current = new AbortController()
    pick(chooser.current.signal).then(
      (path) => {
        window.clearTimeout(timer)
        if (!alive.current || id !== requestId.current) return
        setSlowPending(false)
        if (path === null) outcome.current.onCancel(); else outcome.current.onPicked(path)
      },
      (reason: unknown) => {
        window.clearTimeout(timer)
        if (!alive.current || id !== requestId.current) return
        setSlowPending(false)
        outcome.current.onError(reason instanceof Error ? reason.message : String(reason))
      },
    )
    return () => { window.clearTimeout(timer) }
  }, [open, pick, attempt])

  if (!open || busy || !slowPending) return null

  // Both actions are secondary: the pending chooser is the primary surface.
  const action = {
    border: '0.5px solid var(--ta-line-control)',
    background: 'transparent',
    color: 'inherit',
    borderRadius: 'var(--ta-radius-pill)',
    padding: '3px 10px',
    font: 'inherit',
    fontSize: 'var(--ta-text-xs)',
    cursor: 'pointer',
  }
  return createElement(
    'div',
    {
      role: 'status',
      style: {
        position: 'fixed',
        bottom: '20px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        padding: '8px 14px',
        borderRadius: 'var(--ta-radius-pill)',
        background: 'var(--ta-surface-1)',
        color: 'var(--ta-ink)',
        border: '0.5px solid var(--ta-line-2)',
        boxShadow: 'var(--dsw-elevation-prominent)',
        fontSize: 'var(--ta-text-sm)',
        whiteSpace: 'nowrap',
      },
    },
    createElement('span', null, t('waiting')),
    createElement(
      'button',
      {
        type: 'button',
        onClick: () => {
          armed.current = false
          chooser.current?.abort()
          setSlowPending(false)
          setAttempt(n => n + 1)
        },
        style: action,
      },
      t('retry'),
    ),
    createElement(
      'button',
      {
        type: 'button',
        onClick: () => {
          requestId.current += 1
          chooser.current?.abort()
          setSlowPending(false)
          outcome.current.onCancel()
        },
        style: action,
      },
      t('cancel'),
    ),
  )
}
