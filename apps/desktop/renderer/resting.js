/** Picture of the unloaded application page; Electron calls `leave` when the page is back under it. */

const LEAVE_MS = 180

const picture = document.querySelector('#picture')

window.traceagentResting = {
  /** Settles once the picture is on screen. */
  painted: picture.decode().then(() => {
    picture.style.width = `${picture.naturalWidth / devicePixelRatio}px`
    return new Promise((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(resolve) }) })
  }),
  /** Fade the picture out, revealing the application under it. */
  leave() {
    document.body.classList.add('leaving')
    return new Promise((resolve) => { setTimeout(resolve, LEAVE_MS) })
  },
}
