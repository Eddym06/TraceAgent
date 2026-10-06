/**
 * Links the user asked to see in the agent browser.
 *
 * A click in the chat happens before the Browser tab may exist, so the address waits here until that tab's
 * frame is ready to take it. Only the latest request matters: an older one the frame never saw is replaced.
 */

/** One address waiting for the Browser tab, numbered so a frame can tell a new request from the one it took. */
export interface LinkRequest {
  readonly seq: number
  readonly url: string
}

/** The queue between whatever was clicked and the Browser tab that opens it. */
export interface LinkRequests {
  /**
   * Ask for an address to be opened in the agent browser.
   * @param url - an absolute http(s) address.
   */
  request(url: string): void
  /** @returns the request no frame has taken yet, if any. */
  pending(): LinkRequest | undefined
  /**
   * Mark a request as handed to a frame.
   * @param seq - the request that was taken; a newer one stays pending.
   */
  take(seq: number): void
  /**
   * @param listener - called after every new request.
   * @returns the unsubscribe function.
   */
  subscribe(listener: () => void): () => void
}

/**
 * Create the queue.
 * @returns an empty {@link LinkRequests}.
 */
export function createLinkRequests(): LinkRequests {
  let current: LinkRequest | undefined
  let seq = 0
  const listeners = new Set<() => void>()
  return {
    request(url) {
      current = { seq: ++seq, url }
      for (const listener of [...listeners]) listener()
    },
    pending: () => current,
    take(taken) {
      if (current?.seq === taken) current = undefined
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

/**
 * The address a click should open in the agent browser, if it is that kind of click.
 *
 * Only a plain primary click on a link to another site inside a chat turn qualifies. A modified click keeps
 * the browser's own meaning (new tab, new window, download), and links into this app stay in this app.
 * @param event - the click.
 * @param origin - this app's origin.
 * @returns the address, or undefined when the click is not one to take over.
 */
export function agentBrowserLink(event: MouseEvent, origin: string): string | undefined {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return undefined
  const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
  if (!(anchor instanceof HTMLAnchorElement) || anchor.closest('[data-chat-turn]') === null) return undefined
  if (anchor.protocol !== 'http:' && anchor.protocol !== 'https:') return undefined
  return anchor.origin === origin ? undefined : anchor.href
}
