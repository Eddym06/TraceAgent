/**
 * Spotting a page that asks for a human (a CAPTCHA, Google's "unusual traffic" page, a bot check) so the
 * agent hands it to the user instead of retrying. Detection only: nothing here tries to pass the check.
 * @module @eddym06/traceagent-tool-browser/src/challenge
 */

import type { Item } from './observe.ts'

const URL_PATTERN = /^https?:\/\/[^/]*google\.[a-z.]+\/sorry\//i
const TITLE_PATTERN = new RegExp([
  'just a moment', 'attention required', 'unusual traffic', 'tr[aá]fico inusual', 'captcha',
  'verify you are human', 'are you a robot', 'before you continue to google', 'antes de ir a google',
].join('|'), 'i')
const TEXT_PATTERN = new RegExp([
  'unusual traffic from your computer', 'our systems have detected unusual traffic', 'tr[aá]fico inusual',
  'not a robot', 'no soy un robot', "verify (?:that )?you(?:'re| are) (?:a )?human",
  'verifica que eres (?:una persona|humano)', 'checking if the site connection is secure',
  "confirm you(?:'re| are) not a robot", 'complete the security check',
].join('|'), 'i')

/**
 * Whether a page looks like a check that only a person can pass.
 * @param url - the page address.
 * @param title - the page title.
 * @param text - the start of the visible text.
 * @returns `true` when the page is such a check.
 */
export function looksLikeChallenge(url: string, title: string, text: string): boolean {
  return URL_PATTERN.test(url) || TITLE_PATTERN.test(title) || TEXT_PATTERN.test(text.slice(0, 1200))
}

/**
 * The start of a page's text rebuilt from the last observation, in page order, so the check after each action
 * does not make the page lay out its whole body again to read `innerText`.
 * @param items - the observation's items.
 * @param limit - how many characters to keep.
 * @returns headings, text runs and element names joined by newlines, cut at `limit`.
 */
export function observedText(items: readonly Item[], limit = 1200): string {
  let text = ''
  for (const item of items) {
    const part = item.k === 'e' ? item.e.name : item.k === 'h' || item.k === 't' ? item.text : ''
    if (part === '') continue
    text += text === '' ? part : `\n${part}`
    if (text.length >= limit) break
  }
  return text.slice(0, limit)
}

/** What the model is told when a page is a check: ask the user to pass it in the viewer, and wait. */
export const CHALLENGE_NOTE = [
  'This page is a CAPTCHA or "unusual traffic" check that only a person can pass.',
  'Do not retry, reload or try to pass it yourself.',
  'Tell the user, in their language, to open the Browser panel and solve it directly in the page',
  '(their first click takes control and pauses you), then to say when it is done.',
  'Wait for their answer, then call browser_observe to continue.',
].join(' ')
