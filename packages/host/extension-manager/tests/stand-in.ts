/** Local stand-ins for the publisher's page, the installer, and the program, for tests of the whole flow. */

import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import type { ProgramResult } from '../src/programs.ts'
import type { ReleaseSource } from '../src/release.ts'

/** Listen on a port of this computer; 0 picks a free one. */
async function listen(server: Server, port: number): Promise<number> {
  const listening: PromiseWithResolvers<void> = Promise.withResolvers()
  server.on('error', listening.reject)
  server.listen(port, '127.0.0.1', listening.resolve)
  await listening.promise
  return (server.address() as { port: number }).port
}

async function close(server: Server): Promise<void> {
  const closed: PromiseWithResolvers<void> = Promise.withResolvers()
  server.close(() => { closed.resolve() })
  server.closeAllConnections()
  await closed.promise
}

/** A port that nothing uses now. */
export async function freePort(): Promise<number> {
  const server = createServer()
  const port = await listen(server, 0)
  await close(server)
  return port
}

/** An open program: its health, its state, and one tool over MCP. */
export class FakeProgram {
  dirty = false
  /** Answers every look with this body when set. */
  health: string | undefined
  /** Answers the question about its project with this body when set. */
  state: string | undefined
  /** Accepts connections and answers nothing. */
  silent = false
  /** What the program says about using it over MCP. */
  instructions: string | undefined = 'Read the scene first.'
  /** Refuses MCP. */
  broken = false
  port = 0
  private readonly server = createServer((request, response) => {
    this.answer(request, response).catch((error: unknown) => { response.writeHead(500).end(String(error)) })
  })

  async start(port: number): Promise<this> {
    this.port = await listen(this.server, port)
    return this
  }

  async stop(): Promise<void> {
    if (this.server.listening) await close(this.server)
  }

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (this.silent) return
    if (request.url === '/') {
      response.writeHead(200, { 'content-type': 'text/html' }).end('<h1>Stand-in workbench</h1>')
      return
    }
    if (request.url === '/api/health') {
      response.end(this.health ?? JSON.stringify({ ok: true, version: '9.9', plugin_errors: {}, clients: 0 }))
      return
    }
    if (request.url === '/api/state') {
      response.end(this.state ?? JSON.stringify({ dirty: this.dirty, document: { name: 'Prensa de banco' } }))
      return
    }
    if (this.broken) {
      response.writeHead(500).end('broken')
      return
    }
    const mcp = new McpServer({ name: 'agent3d', version: '9.9' }, this.instructions === undefined ? {} : { instructions: this.instructions })
    mcp.registerTool('scene', { description: 'Reads the scene.', inputSchema: {} }, () => ({ content: [{ type: 'text', text: 'one part' }] }))
    const transport = new StreamableHTTPServerTransport({})
    response.on('close', () => {
      void transport.close()
      void mcp.close()
    })
    await mcp.connect(transport as Transport)
    await transport.handleRequest(request, response)
  }
}

/** The publisher's page with one installer. */
export class FakePublisher {
  /** Body of the published file; its bytes are what the installer checks. */
  readonly file: Buffer
  /** What the API answers; undefined is the real release. */
  release: { status: number; body: string } | undefined
  digest: string | null
  size: number
  name = 'Agent3D-Instalar-1.4.0.exe'
  /** How the download ends. */
  download: 'whole' | 'missing' | 'endless' = 'whole'
  /** Requests for the release description. */
  lookups = 0
  source: ReleaseSource = { latest: '', downloads: '', asset: /^Agent3D-Instalar-(\d+(?:\.\d+)+)\.exe$/ }
  private readonly server = createServer((request, response) => {
    if (request.url === '/latest') {
      this.lookups++
      response.writeHead(this.release?.status ?? 200).end(this.release?.body ?? JSON.stringify({
        assets: [
          { size: 1 },
          { name: 'notes.txt' },
          { name: this.name, size: this.size, digest: this.digest, browser_download_url: `${this.source.downloads}v1/${this.name}` },
        ],
      }))
    } else if (this.download === 'missing') {
      response.writeHead(404).end()
    } else if (this.download === 'endless') {
      response.write(this.file.subarray(0, 100_000))
    } else {
      response.end(this.file)
    }
  })

  /** @param bytes - size of the installer. */
  constructor(bytes = 300_000) {
    this.file = Buffer.alloc(bytes, 'installer ')
    this.digest = `sha256:${createHash('sha256').update(this.file).digest('hex')}`
    this.size = bytes
  }

  async start(): Promise<this> {
    const address = `http://127.0.0.1:${String(await listen(this.server, 0))}/`
    this.source = { ...this.source, latest: `${address}latest`, downloads: `${address}download/` }
    return this
  }

  stop(): Promise<void> {
    return close(this.server)
  }
}

/** One computer on which the installer and the program run. */
export class FakeComputer {
  /** Every program run to its end. */
  readonly runs: { command: string; args: readonly string[] }[] = []
  /** Every program left open. */
  readonly launches: { command: string; args: readonly string[]; env: Readonly<Record<string, string>> }[] = []
  /** The open program. */
  program: FakeProgram | undefined
  /** Folder the installer registered; undefined when the registry cannot be read. */
  registered: string | undefined = ''
  /** What the installer or the uninstaller answers in place of doing its work. */
  refusal: ProgramResult | Error | undefined
  launchError: Error | undefined
  /** Whether a launched program answers. */
  answers = true
  /** Whether the uninstaller removes the folder. */
  removes = true
  private readonly programs: FakeProgram[] = []

  /**
   * @param directory - folder in which the installer puts the program.
   * @param installer - bytes an installer must have to work.
   */
  constructor(readonly directory: string, private readonly installer: Buffer) {}

  /** Put the program on this computer. */
  async place(directory = this.directory, mark = '\uFEFFAgent3D 1.4.0 (abc1234)\r\n'): Promise<void> {
    await mkdir(join(directory, 'app', 'skill'), { recursive: true })
    await writeFile(join(directory, 'agent3d-instalado.txt'), mark)
    await writeFile(join(directory, 'app', 'skill', 'SKILL.md'), '---\nname: agent3d\ndescription: Design parts.\n---\nMeasure first.\n')
  }

  /** Open the program as the user would. */
  async open(port: number): Promise<FakeProgram> {
    this.program = await new FakeProgram().start(port)
    this.programs.push(this.program)
    return this.program
  }

  readonly run = async (command: string, args: readonly string[]): Promise<ProgramResult> => {
    if (command === 'reg.exe') {
      if (this.registered === undefined) throw new Error('ENOENT')
      return this.registered === ''
        ? { code: 1, stdout: '', stderr: 'not found' }
        : { code: 0, stdout: `\r\nHKEY_CURRENT_USER\\x\r\n    InstallLocation    REG_SZ    ${this.registered}\r\n\r\n`, stderr: '' }
    }
    this.runs.push({ command, args })
    if (this.refusal instanceof Error) throw this.refusal
    if (this.refusal !== undefined) return this.refusal
    if (args[0] === '/silencioso') {
      if (!(await readFile(command)).equals(this.installer)) throw new Error('not the published installer')
      await this.place()
    } else if (this.removes) {
      await this.program?.stop()
      await rm(this.directory, { recursive: true })
    }
    return { code: 0, stdout: '', stderr: '' }
  }

  readonly launch = async (command: string, args: readonly string[], env: Readonly<Record<string, string>>): Promise<void> => {
    this.launches.push({ command, args, env })
    if (this.launchError !== undefined) throw this.launchError
    if (this.answers) await this.open(Number(env.AGENT3D_PORT))
  }

  async stop(): Promise<void> {
    await Promise.all(this.programs.map(program => program.stop()))
  }
}
