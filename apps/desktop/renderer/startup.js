const api = window.traceagentDesktop

async function main() {
  const { id, messages } = await api.locale()
  document.documentElement.lang = id
  document.querySelector('#page-title').textContent = messages.startupLoading
  document.querySelector('#restart').textContent = messages.restartApplication
  document.querySelector('#disable-plugins').textContent = messages.disableThirdPartyPlugins
  document.querySelector('#reset-configuration').textContent = messages.resetConfiguration
  document.querySelector('#reset-advice').textContent = messages.startupConfigurationAdvice
  document.querySelector('#reinstall-advice').textContent = messages.startupReinstallAdvice
  const installing = location.hash === '#installing'
  const megabytes = new Intl.NumberFormat(id, { maximumFractionDigits: 1 })
  // Download progress arrives only while the release downloads; afterwards the installer runs.
  let progress
  function renderProgress() {
    const downloading = installing && progress !== undefined
    document.querySelector('#progress').hidden = !downloading
    document.querySelector('#progress-text').hidden = !downloading
    if (!downloading) return
    document.querySelector('#progress').value = progress.percent
    const done = megabytes.format(progress.transferred / 1e6)
    const total = megabytes.format(progress.total / 1e6)
    document.querySelector('#progress-text').textContent = Math.floor(progress.percent) + '% · ' + done + ' / ' + total + ' MB'
    document.querySelector('#spinner').hidden = true
    document.querySelector('#title').textContent = messages.updateDownloading
  }
  function render(state) {
    const failed = state.phase === 'error' && !installing
    document.querySelector('main').setAttribute('aria-busy', String(!failed))
    document.querySelector('#spinner').hidden = failed
    document.querySelector('#title').textContent = failed ? messages.startupFailed : installing ? messages.updateInstalling : messages.startupLoading
    document.querySelector('#description').textContent = failed ? messages.startupErrorDescription : installing ? messages.updateInstallingDescription : messages.startupLoadingDescription
    document.querySelector('#error').hidden = !failed
    document.querySelector('#error').textContent = failed ? state.message : ''
    document.querySelector('#actions').hidden = !failed
    for (const button of document.querySelectorAll('#actions button')) button.disabled = !failed
    for (const selector of ['#disable-plugins', '#reset-configuration', '#reset-advice']) {
      document.querySelector(selector).hidden = !failed || !state.profileRecovery
    }
    document.querySelector('#reinstall-advice').hidden = !failed
  }
  if (installing) {
    api.updates?.subscribe(state => {
      progress = state.progress
      if (progress === undefined) {
        document.querySelector('#spinner').hidden = false
        document.querySelector('#title').textContent = messages.updateInstalling
      }
      renderProgress()
    })
  }
  let changed = false
  const unsubscribe = api.backend.subscribe(state => { changed = true; render(state) })
  window.addEventListener('pagehide', unsubscribe, { once: true })
  const initial = await api.backend.status()
  if (!changed) render(initial)
  async function recover(operation) {
    render({ phase: 'starting' })
    try { await operation() }
    catch (error) {
      const current = await api.backend.status().catch(() => undefined)
      render(current?.phase === 'error' ? current : { phase: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }
  document.querySelector('#disable-plugins').addEventListener('click', () => { void recover(() => api.disablePlugins()) })
  document.querySelector('#reset-configuration').addEventListener('click', () => { void recover(() => api.resetConfiguration()) })
  document.querySelector('#restart').addEventListener('click', () => { void recover(() => api.restart()) })
}

void main()
