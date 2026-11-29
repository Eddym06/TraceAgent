/**
 * The native picking occupant (package-internal; the `./client` surface
 * exposes only the Loader exports). Same-package tests exercise it directly
 * through this module.
 */
import { createElement, useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
// Type-only: the owner contract of the directory-flow holes.
import type { DirectoryFlowOwnerProps } from '@eddym06/traceagent-client-ui-workspace/client'

/** Delay before showing the non-blocking Cancel / Retry pill when the OS picker has not returned. */
const SLOW_PICK_NOTICE_MS = 2_500

/** Injected face: the wire call the flow drives (bound in apply's closure). */
export interface NativeFlowInjected {
  /** Ask the local Host to open its native single-directory chooser. */
  pick: () => Promise<string | null>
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
export function NativeDirectoryFlow(props: DirectoryFlowOwnerProps & NativeFlowInjected): ReactElement | null {
  const { open, busy, pick } = props
  const armed = useRef(false)
  const requestId = useRef(0)
  const [attempt, setAttempt] = useState(0)
  const [slowPending, setSlowPending] = useState(false)
  // Callbacks ride a ref so the settled pick reports through the owner's
  // latest handlers, not the ones captured when the chooser opened.
  const outcome = useRef(props)
  outcome.current = props
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  useEffect(() => {
    if (!open) {
      armed.current = false
      requestId.current += 1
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
    pick().then(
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
        borderRadius: '999px',
        background: 'var(--ds-surface-elevated, #1e1f24)',
        color: 'var(--ds-text-primary, #f4f4f5)',
        border: '1px solid var(--ds-border-subtle, rgba(255,255,255,0.14))',
        boxShadow: '0 10px 28px rgba(0,0,0,0.32)',
        fontSize: '13px',
      },
    },
    createElement('span', null, 'Waiting for the file explorer…'),
    createElement(
      'button',
      {
        type: 'button',
        onClick: () => {
          armed.current = false
          setSlowPending(false)
          setAttempt(n => n + 1)
        },
        style: {
          border: '1px solid var(--ds-border-subtle, rgba(255,255,255,0.18))',
          background: 'transparent',
          color: 'inherit',
          borderRadius: '999px',
          padding: '3px 10px',
          fontSize: '12px',
          cursor: 'pointer',
        },
      },
      'Retry',
    ),
    createElement(
      'button',
      {
        type: 'button',
        onClick: () => {
          requestId.current += 1
          setSlowPending(false)
          outcome.current.onCancel()
        },
        style: {
          border: 'none',
          background: 'var(--ds-accent-primary, #3b82f6)',
          color: '#fff',
          borderRadius: '999px',
          padding: '3px 10px',
          fontSize: '12px',
          cursor: 'pointer',
        },
      },
      'Cancel',
    ),
  )
}
