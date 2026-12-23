/**
 * The page function behind the viewer's sound button. Playwright serializes it into each tab, so it must stay
 * self-contained: no imports, no closures over module state.
 * @module @eddym06/traceagent-tool-browser/src/page/viewer-mute
 */

/**
 * Mutes or restores the page's media for the viewer's sound button. An element muted here remembers its own earlier
 * `muted` value in `data-ta-prev-muted`, so unmuting restores exactly what the page had, and the audio tap can tell
 * a viewer mute from the page's own. While muted, a capturing `play` listener mutes elements that start later.
 * @param nextMuted - `true` to mute, `false` to restore.
 */
export function viewerMute(nextMuted: boolean): void {
  const w = window as unknown as { __taMutePlay?: (event: Event) => void; __taAudio?: { setMuted: (muted: boolean) => void } }
  const mute = (media: HTMLMediaElement): void => {
    if (!media.hasAttribute('data-ta-prev-muted')) media.setAttribute('data-ta-prev-muted', media.muted ? '1' : '0')
    media.muted = true
  }
  for (const element of document.querySelectorAll('audio, video')) {
    const media = element as HTMLMediaElement
    if (nextMuted) mute(media)
    else if (media.hasAttribute('data-ta-prev-muted')) {
      media.muted = media.getAttribute('data-ta-prev-muted') === '1'
      media.removeAttribute('data-ta-prev-muted')
    }
  }
  // Sound generated with Web Audio has no element; the audio tap holds its output.
  w.__taAudio?.setMuted(nextMuted)
  if (nextMuted && w.__taMutePlay === undefined) {
    w.__taMutePlay = (event: Event): void => {
      const target = event.target
      if (target instanceof HTMLMediaElement) mute(target)
    }
    document.addEventListener('play', w.__taMutePlay, true)
  } else if (!nextMuted && w.__taMutePlay !== undefined) {
    document.removeEventListener('play', w.__taMutePlay, true)
    delete w.__taMutePlay
  }
}
