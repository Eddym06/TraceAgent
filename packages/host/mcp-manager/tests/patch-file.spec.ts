import { describe, expect, it } from 'vitest'
import {
  appendRow, composeGuide, parseRows, removeRow, renderRow, setDescription,
} from '../src/patch-file.ts'

/** A profile patch shaped like a real one: a `!!js` row, comments, two MCP rows, and a non-MCP row. */
const PATCH = `# Your patch layer.
- id: webserver
  config:
    port: !!js ctx.webStartup.port ?? 3085

# MCP servers bridged by the mcp client.
- insert:
    # chrome devtools; --port is the CDP port.
    - id: mcp-chrome-devtools
      name: '@eddym06/traceagent-mcp-client'
      config:
        serverName: chrome-devtools
        description: 'Drive a real Chrome.'
        transport: stdio
        command: node
        args:
          - 'C:\\tools\\index.js'
          - --port=9224
        env:
          TOKEN: abc

    # fetch, over uvx.
    - id: mcp-fetch
      name: '@eddym06/traceagent-mcp-client'
      config:
        serverName: fetch
        transport: stdio
        command: uvx
        args:
          - mcp-server-fetch

- insert:
    - id: ta-terminal
      name: '@eddym06/traceagent-terminal'
`

describe('parseRows', () => {
  it('reads only mcp-client rows, with their launch fields', () => {
    const rows = parseRows(PATCH)
    expect(rows.map(row => row.id)).toEqual(['mcp-chrome-devtools', 'mcp-fetch'])
    expect(rows[0]).toMatchObject({
      serverName: 'chrome-devtools',
      transport: 'stdio',
      command: 'node',
      args: ['C:\\tools\\index.js', '--port=9224'],
      description: 'Drive a real Chrome.',
      envKeys: ['TOKEN'],
    })
    expect(rows[1]).toMatchObject({ serverName: 'fetch', description: '', args: ['mcp-server-fetch'], envKeys: [] })
  })

  it('tolerates CRLF files', () => {
    expect(parseRows(PATCH.replaceAll('\n', '\r\n')).map(row => row.serverName)).toEqual(['chrome-devtools', 'fetch'])
  })

  it('returns nothing for an empty file', () => {
    expect(parseRows('')).toEqual([])
  })
})

describe('renderRow and appendRow', () => {
  const request = { serverName: 'files', transport: 'stdio' as const, description: '', command: 'npx', args: ['-y', 'srv'], url: '', env: {}, headers: {}, signIn: false }

  it('renders a row the reader reads back', () => {
    const rendered = renderRow({ ...request, description: 'It\'s files.' })
    if ('error' in rendered) throw new Error(rendered.error)
    expect(rendered.rowId).toBe('mcp-files')
    expect(parseRows(rendered.block)[0]).toMatchObject({
      id: 'mcp-files', serverName: 'files', command: 'npx', args: ['-y', 'srv'], description: 'It\'s files.',
    })
  })

  it('renders an http row', () => {
    const rendered = renderRow({ ...request, transport: 'streamable-http', url: 'https://example.com/mcp' })
    if ('error' in rendered) throw new Error(rendered.error)
    expect(parseRows(rendered.block)[0]).toMatchObject({ transport: 'streamable-http', url: 'https://example.com/mcp' })
  })

  it('renders environment, headers, and the time a sign-in needs', () => {
    const local = renderRow({ ...request, env: { API_KEY: '[EnvyLock:MCP_FILES_API_KEY]' }, signIn: true })
    if ('error' in local) throw new Error(local.error)
    expect(local.block).toContain('        env:\n          API_KEY: \'[EnvyLock:MCP_FILES_API_KEY]\'\n')
    expect(local.block).toContain('        connectTimeoutMs: 300000\n        reconnect:\n          maxAttempts: 2\n')
    expect(parseRows(local.block)[0]).toMatchObject({ envKeys: ['API_KEY'], secretNames: ['MCP_FILES_API_KEY'], serverName: 'files' })
    const remote = renderRow({ ...request, transport: 'streamable-http', url: 'https://x.test', headers: { Authorization: 'Bearer [EnvyLock:K]' } })
    if ('error' in remote) throw new Error(remote.error)
    expect(remote.block).toContain('        headers:\n          Authorization: \'Bearer [EnvyLock:K]\'\n')
  })

  it.each([
    [{ env: { 'bad key': 'x' } }, /env entry "bad key"/],
    [{ transport: 'streamable-http' as const, url: 'https://x.test', headers: { A: 'x\ny' } }, /headers entry "A"/],
    [{ serverName: 'bad name' }, /serverName/],
    [{ serverName: 'x'.repeat(33) }, /serverName/],
    [{ command: '' }, /command/],
    [{ command: 'a\nb' }, /command/],
    [{ args: ['a\nb'] }, /args/],
    [{ transport: 'streamable-http' as const, url: 'ftp://x' }, /url/],
  ])('refuses %j', (override, reason) => {
    const rendered = renderRow({ ...request, ...override })
    expect('error' in rendered && rendered.error).toMatch(reason)
  })

  it('replaces the empty-list marker instead of appending after it', () => {
    const rendered = renderRow(request)
    if ('error' in rendered) throw new Error(rendered.error)
    const next = appendRow('# Your patch layer.\n[]\n\n', rendered.block)
    expect(next).not.toMatch(/^\[\]$/m)
    expect(next.startsWith('# Your patch layer.\n\n- insert:')).toBe(true)
    expect(parseRows(next).map(row => row.id)).toEqual(['mcp-files'])
    // A file that also holds other rows keeps them and appends normally.
    expect(appendRow('- id: a\n  config: {}\n', rendered.block).startsWith('- id: a')).toBe(true)
  })

  it('appends after existing content and leaves it untouched', () => {
    const rendered = renderRow(request)
    if ('error' in rendered) throw new Error(rendered.error)
    const next = appendRow(PATCH, rendered.block)
    expect(next.startsWith(PATCH)).toBe(true)
    expect(parseRows(next).map(row => row.id)).toEqual(['mcp-chrome-devtools', 'mcp-fetch', 'mcp-files'])
    expect(appendRow('', rendered.block)).toBe(rendered.block)
    expect(appendRow('- id: a', rendered.block).startsWith('- id: a\n\n- insert:')).toBe(true)
  })
})

describe('removeRow', () => {
  it('removes a row with its own comment and keeps its neighbours and other rows', () => {
    const next = removeRow(PATCH, 'mcp-chrome-devtools')!
    expect(parseRows(next).map(row => row.id)).toEqual(['mcp-fetch'])
    expect(next).not.toContain('chrome devtools; --port')
    expect(next).toContain('# fetch, over uvx.')
    expect(next).toContain('port: !!js ctx.webStartup.port ?? 3085')
    expect(next).toContain('id: ta-terminal')
  })

  it('drops the insert wrapper together with its last row', () => {
    const one = removeRow(PATCH, 'mcp-chrome-devtools')!
    const none = removeRow(one, 'mcp-fetch')!
    expect(parseRows(none)).toEqual([])
    // Comments the user wrote above the wrapper are theirs and stay; only one wrapper remains.
    expect(none).toContain('# MCP servers bridged by the mcp client.')
    expect(none.match(/- insert:/g)).toHaveLength(1)
    expect(none).toContain('id: ta-terminal')
    expect(none).toContain('id: webserver')
  })

  it('leaves a valid empty list when the last row goes and nothing else remains', () => {
    const only = '# header\n\n- insert:\n    - id: mcp-a\n      name: \'@eddym06/traceagent-mcp-client\'\n      config:\n        serverName: a\n'
    expect(removeRow(only, 'mcp-a')).toBe('# header\n[]\n')
  })

  it('does not touch a non-MCP row or an unknown id', () => {
    expect(removeRow(PATCH, 'ta-terminal')).toBeUndefined()
    expect(removeRow(PATCH, 'nope')).toBeUndefined()
  })
})

describe('setDescription', () => {
  it('replaces an existing description', () => {
    const next = setDescription(PATCH, 'mcp-chrome-devtools', 'It\'s a  browser.\nReal.')!
    expect(parseRows(next)[0]!.description).toBe('It\'s a browser. Real.')
  })

  it('inserts a description after serverName when the row has none', () => {
    const next = setDescription(PATCH, 'mcp-fetch', 'Fetch pages.')!
    expect(parseRows(next)[1]!.description).toBe('Fetch pages.')
    expect(parseRows(next)[0]!.description).toBe('Drive a real Chrome.')
  })

  it('refuses an unknown row', () => {
    expect(setDescription(PATCH, 'nope', 'x')).toBeUndefined()
  })
})

describe('composeGuide', () => {
  it('lists only described servers, and is empty when none is described', () => {
    const rows = parseRows(PATCH)
    expect(composeGuide(rows)).toContain('- chrome-devtools: Drive a real Chrome.')
    expect(composeGuide(rows)).not.toContain('mcp__fetch__')
    expect(composeGuide(rows.map(row => ({ ...row, description: '' })))).toBe('')
  })
})
