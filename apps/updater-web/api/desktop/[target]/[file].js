const ALLOWED_TARGETS = new Set(['win-x64', 'mac-arm64', 'mac-x64'])
const REPO = 'Eddym06/TraceAgent'

export default function handler(req, res) {
  const { target, file } = req.query ?? {}
  if (typeof target !== 'string' || !ALLOWED_TARGETS.has(target)) {
    res.status(404).json({ error: 'Unsupported desktop target' })
    return
  }
  if (typeof file !== 'string' || file === '' || file.includes('..') || file.includes('/')) {
    res.status(400).json({ error: 'Invalid artifact filename' })
    return
  }
  const location = `https://github.com/${REPO}/releases/latest/download/${encodeURIComponent(file)}`
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate')
  res.redirect(302, location)
}
