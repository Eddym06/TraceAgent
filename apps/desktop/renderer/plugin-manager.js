const api = window.traceagentDesktop

async function main() {
  const locale = await api.locale()
  const messages = locale.messages
  const message = (key, values = {}) => messages[key].replaceAll(/\{([^{}]+)\}/gu, (placeholder, name) => values[name] ?? placeholder)
  document.documentElement.lang = locale.id
  document.querySelector('#page-title').textContent = messages.pluginManagerTitle
  document.querySelector('#title').textContent = messages.pluginManagerTitle
  document.querySelector('#description').textContent = messages.pluginManagerDescription
  document.querySelector('#refresh').textContent = messages.refresh
  document.querySelector('#package-label').textContent = messages.npmPackage
  document.querySelector('#install').textContent = messages.install
  document.querySelector('#installed-heading').textContent = messages.installed
  document.querySelector('#empty').textContent = messages.noPlugins

  document.querySelector('#recovery-description').textContent = messages.recoveryDescription
  document.querySelector('#retry').textContent = messages.retry
  document.querySelector('#disable-all').textContent = messages.disableAll

  const list = document.querySelector('#plugins')
  const empty = document.querySelector('#empty')
  const status = document.querySelector('#status')
  const form = document.querySelector('#install-form')
  const input = document.querySelector('#package-spec')
  const refresh = document.querySelector('#refresh')

  function setBusy(busy, statusMessage = '') {
    for (const control of document.querySelectorAll('button, input')) control.disabled = busy
    document.querySelector('main').setAttribute('aria-busy', String(busy))
    status.textContent = statusMessage
  }

  function fail(error) {
    status.textContent = error instanceof Error ? error.message : String(error)
    status.dataset.tone = 'error'
  }

  const REMOVE_CONFIRM_MS = 4000

  function button(label, className) {
    const control = document.createElement('button')
    control.type = 'button'
    control.textContent = label
    if (className !== undefined) control.className = className
    return control
  }

  // Electron does not implement window.prompt (it returns undefined), so the target
  // version is edited inline in the row instead of in a dialog.
  function editVersion(plugin, actions) {
    const form = document.createElement('form')
    form.className = 'version-form'
    const input = document.createElement('input')
    input.value = plugin.version
    input.required = true
    input.autocomplete = 'off'
    input.spellcheck = false
    input.setAttribute('aria-label', message('targetVersion', { name: plugin.name }))
    const submit = button(messages.update)
    submit.type = 'submit'
    const cancel = button(messages.cancel, 'quiet')
    form.append(input, submit, cancel)
    const close = () => {
      form.replaceWith(actions)
      actions.querySelector('.update')?.focus()
    }
    cancel.addEventListener('click', close)
    form.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      close()
    })
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      const next = input.value.trim()
      if (next === '' || next === plugin.version) {
        close()
        return
      }
      void run(() => api.plugins.update(plugin.name, next), message('updating', { name: plugin.name }))
    })
    actions.replaceWith(form)
    input.focus()
    input.select()
  }

  async function render() {
    const backend = await api.backend.status()
    document.querySelector('#recovery').hidden = backend.phase !== 'error'
    document.querySelector('#startup-error').textContent = backend.phase === 'error' ? backend.message : ''
    const plugins = await api.plugins.list()
    list.replaceChildren(...plugins.map(plugin => {
      const item = document.createElement('li')
      item.dataset.enabled = String(plugin.enabled)
      const identity = document.createElement('span')
      identity.className = 'package-identity'
      const name = document.createElement('span')
      name.className = 'package-name'
      name.textContent = plugin.name
      name.title = plugin.name
      const version = document.createElement('span')
      version.className = 'package-version'
      version.textContent = plugin.enabled ? plugin.version : `${plugin.version} · ${messages.disabled}`
      identity.append(name, version)
      const actions = document.createElement('span')
      actions.className = 'package-actions'
      const toggle = button(plugin.enabled ? messages.disable : messages.enable, 'quiet')
      toggle.addEventListener('click', () => void run(
        () => api.plugins.toggle(plugin.name, !plugin.enabled), messages.changingActivation,
      ))
      const update = button(messages.update, 'quiet update')
      update.addEventListener('click', () => { editVersion(plugin, actions) })
      // Removal deletes the package from Desktop, so the first press only arms it.
      const remove = button(messages.remove, 'quiet remove')
      let disarm
      remove.addEventListener('click', () => {
        if (remove.dataset.armed !== 'true') {
          remove.dataset.armed = 'true'
          remove.textContent = messages.confirmRemove
          disarm = window.setTimeout(() => {
            delete remove.dataset.armed
            remove.textContent = messages.remove
          }, REMOVE_CONFIRM_MS)
          return
        }
        window.clearTimeout(disarm)
        void run(() => api.plugins.remove(plugin.name), message('removing', { name: plugin.name }))
      })
      actions.append(toggle, update, remove)
      item.append(identity, actions)
      return item
    }))
    empty.hidden = plugins.length !== 0
  }

  async function run(operation, statusMessage) {
    setBusy(true, statusMessage)
    delete status.dataset.tone
    try {
      await operation()
      await render()
      status.textContent = messages.operationComplete
    } catch (error) {
      fail(error)
    } finally {
      setBusy(false, status.textContent)
    }
  }

  async function load(statusMessage, success) {
    setBusy(true, statusMessage)
    delete status.dataset.tone
    try {
      await render()
      status.textContent = success
    } catch (error) {
      fail(error)
    } finally {
      setBusy(false, status.textContent)
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault()
    const spec = input.value.trim()
    if (spec === '') return
    void run(async () => {
      await api.plugins.add(spec)
      input.value = ''
    }, message('installing', { spec }))
  })
  document.querySelector('#retry').addEventListener('click', () => void run(() => api.backend.retry(), messages.retry))
  document.querySelector('#disable-all').addEventListener('click', () => void run(() => api.plugins.disableAll(), messages.changingActivation))
  refresh.addEventListener('click', () => void load(messages.refreshing, messages.refreshed))

  await load(messages.loadingPlugins, '')
}

void main()
