import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const DIST_ROOT = fileURLToPath(new URL('../dist', import.meta.url))

interface ManifestIcon { src: string; sizes: string; type: string; purpose: string }

it('ships install metadata with the built web application', async () => {
  const index = await readFile(join(DIST_ROOT, 'index.html'), 'utf8')
  expect(index).toContain('<link rel="manifest" href="./manifest.webmanifest" />')

  const manifest = JSON.parse(await readFile(join(DIST_ROOT, 'manifest.webmanifest'), 'utf8')) as { icons: ManifestIcon[] }
  expect(manifest).toEqual({
    id: '/',
    name: 'TraceAgent',
    short_name: 'TraceAgent',
    description: 'Follow and answer agent sessions from your phone.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    theme_color: '#0c0d0f',
    background_color: '#0c0d0f',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
    ],
  })
  // Every icon the manifest names ships beside it, so an install never points at a missing file.
  for (const icon of manifest.icons) expect(existsSync(join(DIST_ROOT, icon.src.slice(1))), icon.src).toBe(true)
})

it('ships a favicon whose mark sits on its own dark tile', async () => {
  const favicon = await readFile(join(DIST_ROOT, 'favicon.svg'), 'utf8')
  // The tile carries its own background, so the light mark stays legible
  // under both light and dark browser chrome without a color-scheme query.
  expect(favicon).toMatch(/<rect width="64" height="64" rx="14" fill="#0c0d0f"\/>/)
  expect(favicon).toContain('data-glyph-variant="flat"')
})
