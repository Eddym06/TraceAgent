import { describe, expect, it } from 'vitest'
import { NAVIGATION_GRACE_MS, awaitNavigation } from '../src/navigation.ts'

async function elapsed(run: () => Promise<void>): Promise<number> {
  const started = Date.now()
  await run()
  return Date.now() - started
}

describe('awaitNavigation', () => {
  const signal = new AbortController().signal

  it('does not wait after an action that is not expected to navigate', async () => {
    expect(await elapsed(() => awaitNavigation(signal, 'none', { navigated: () => false, started: () => false }))).toBeLessThan(50)
  })

  it('waits only the short grace for a plain button that does not navigate', async () => {
    const ms = await elapsed(() => awaitNavigation(signal, 'possible', { navigated: () => false, started: () => false }))
    expect(ms).toBeGreaterThanOrEqual(NAVIGATION_GRACE_MS.possible - 30)
    expect(ms).toBeLessThan(NAVIGATION_GRACE_MS.likely)
  })

  it('ends the grace as soon as the document request is sent and waits for the commit', async () => {
    let started = false
    let committed = false
    setTimeout(() => { started = true }, 40)
    setTimeout(() => { committed = true }, 120)
    const ms = await elapsed(() => awaitNavigation(signal, 'likely', { navigated: () => committed, started: () => started }))
    expect(committed).toBe(true)
    expect(ms).toBeLessThan(400)
  })

  it('waits for a navigation that started even when none was expected', async () => {
    let committed = false
    setTimeout(() => { committed = true }, 150)
    await awaitNavigation(signal, 'none', { navigated: () => committed, started: () => true })
    expect(committed).toBe(true)
  })

  it('stops waiting when the signal aborts', async () => {
    const controller = new AbortController()
    setTimeout(() => { controller.abort() }, 30)
    expect(await elapsed(() => awaitNavigation(controller.signal, 'likely', { navigated: () => false }))).toBeLessThan(300)
  })
})
