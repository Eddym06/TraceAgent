async function loadVersion() {
  const status = document.getElementById('status-pill')
  try {
    const response = await fetch('/api/version.json', { cache: 'no-store' })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = await response.json()
    document.getElementById('meta-version').textContent = data.version || '—'
    document.getElementById('meta-sha').textContent = data.commitShort || 'local'
    document.getElementById('meta-message').textContent = data.commitMessage || '—'
    document.getElementById('meta-author').textContent = data.commitAuthor || '—'
    document.getElementById('meta-date').textContent = data.publishedAt
      ? new Date(data.publishedAt).toLocaleString()
      : '—'
    if (data.endpoints?.manifest) {
      document.getElementById('ep-manifest').textContent = data.endpoints.manifest
    }
    status.textContent = 'En línea'
    status.classList.add('pill-accent')
  } catch (error) {
    status.textContent = 'Sin conexión'
    console.error(error)
  }
}

void loadVersion()
