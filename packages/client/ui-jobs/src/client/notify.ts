/**
 * One way to raise a browser notification. A phone browser refuses the
 * `Notification` constructor and only shows one through a service worker, so
 * the registered worker is preferred and the constructor is the fallback.
 */

/**
 * Show a notification when the person has allowed them; otherwise do nothing.
 * @param title - notification title.
 * @param options - body and the tag that collapses repeats.
 */
export function notify(title: string, options: { body: string; tag: string }): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  const direct = (): void => {
    try {
      new Notification(title, options)
    } catch {
      // Notification constructor can throw in some restricted contexts.
    }
  }
  const container = (globalThis as { navigator?: { serviceWorker?: ServiceWorkerContainer } }).navigator?.serviceWorker
  if (container === undefined) {
    direct()
    return
  }
  void container.getRegistration()
    .then(async (registration) => {
      if (registration === undefined) direct()
      else await registration.showNotification(title, { ...options, icon: '/icon-192.png' })
    })
    .catch(direct)
}
