/**
 * Remote service behind the Skills settings tab: lists the skills the model can
 * choose from, and creates, removes, and describes the ones in this
 * installation's own skills folder. The model reads each skill's description to
 * decide which one to load; the folder is the one the filesystem provider
 * already watches, so a change reaches the next model step without a restart.
 * @module @eddym06/traceagent-host-skill-manager
 */

import { mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { Remote, TypertRemoteService } from '@eddym06/traceagent-typert-protocol'
import { withFileLock, writeFileAtomic } from '@eddym06/traceagent-atomic-write'
import { taHomePath } from '@eddym06/traceagent-home-paths'
import { BlockAssembler, createUserMessage } from '@eddym06/traceagent-llm'
import type { GenerateOptions } from '@eddym06/traceagent-llm'
import { isSkillName } from '@eddym06/traceagent-skill'
import type {} from '@eddym06/traceagent-agent-default-model'
import { cleanDescription, readBody, readFrontmatter, renderSkill, setDescription } from './skill-file.ts'
import type {
  SkillActionResult, SkillCreateInput, SkillDescribeInput, SkillManagerSnapshot, SkillRemoveInput, SkillRow,
} from './types.ts'

export type * from './types.ts'

/** Plugin configuration. */
export interface Config {
  /**
   * Folder holding the managed skills. Omission resolves to `skills` under this
   * installation's home (`$TA_HOME`), so each installation manages its own.
   */
  skillsRoot?: string
}

/** File a skill bundle keeps its instructions in. */
const SKILL_FILE = 'SKILL.md'
/** Instruction characters quoted to the model when it writes a description. */
const BODY_CHAR_BUDGET = 7000
/** Output cap of the description pass. */
const DESCRIBE_MAX_TOKENS = 240
/** Same rough estimate the MCP manager uses for tool schemas. */
const CHARS_PER_TOKEN = 4
/** tool-skill's default cap on a catalog description. */
const CATALOG_DESCRIPTION_MAX_LENGTH = 500

type SkillListing = Omit<SkillRow, 'catalogTokens'>

/**
 * Estimate the tokens of a skill's catalog line, rendered as tool-skill renders it.
 * @param row - the skill.
 * @returns the estimate, or 0 when the model cannot load the skill and it stays out of the catalog.
 */
export function catalogTokens(row: SkillListing): number {
  if (!row.modelInvocable) return 0
  const normalized = row.description.replaceAll(/\s+/g, ' ').trim()
  const description = normalized.length <= CATALOG_DESCRIPTION_MAX_LENGTH
    ? normalized
    : `${normalized.slice(0, CATALOG_DESCRIPTION_MAX_LENGTH - 3)}...`
  return Math.ceil(`- \`${row.name}\`: ${description}`.length / CHARS_PER_TOKEN)
}

/** Remote-only service managing this installation's skills folder. */
export class SkillManagerGateway extends TypertRemoteService {
  /** Runtime schema. */
  static Config = z.object({
    skillsRoot: z.string(),
  }) as z<Config>

  private readonly root: string
  private readonly stop = new AbortController()

  /**
   * @param ctx - the providing plugin's context.
   * @param config - optional skills folder.
   */
  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'skillManager')
    this.root = config.skillsRoot ?? taHomePath('skills')
    ctx.effect(() => () => { this.stop.abort() }, 'skill-manager: cancel background work')
  }

  private fileOf(name: string): string {
    return join(this.root, name, SKILL_FILE)
  }

  /** Skills in the managed folder, read straight from disk so a change shows at once. */
  private async managedRows(): Promise<SkillListing[]> {
    let entries: string[]
    try {
      entries = (await readdir(this.root, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    const rows: SkillListing[] = []
    for (const name of entries.sort()) {
      if (!isSkillName(name)) continue
      try {
        const text = await readFile(this.fileOf(name), 'utf8')
        const meta = readFrontmatter(text)
        if (meta === undefined) continue
        rows.push({
          name,
          description: meta.description,
          source: 'user-ta',
          path: this.fileOf(name),
          managed: true,
          modelInvocable: !/^disable-model-invocation:\s*(true|yes|on|1)\s*$/im.test(text),
        })
      } catch {
        // A folder without a readable SKILL.md is not a skill.
      }
    }
    return rows
  }

  /* jscpd:ignore-start -- the description generator mirrors ta-host-mcp-manager; both managers ship independently. */
  /** Ask the default model for a short routing description from a skill's instructions. */
  private async generate(name: string, body: string): Promise<string> {
    const selection = this.ctx.get('agentDefaultModel')?.currentSelection()
    const llm = this.ctx.get('llm')
    if (selection === undefined || llm === undefined) throw new Error('no default model is available')
    const options: GenerateOptions = {
      provider: selection.provider,
      model: selection.model,
      temperature: 0.2,
      maxTokens: DESCRIBE_MAX_TOKENS,
      signal: this.stop.signal,
      system: 'You write routing descriptions for an AI assistant\'s skills. Reply with the description only: no preface, quotes, or markdown.',
      messages: [createUserMessage({
        content: [{
          type: 'text',
          text: `Skill "${name}" has these instructions:\n\n${body.slice(0, BODY_CHAR_BUDGET)}\n\n`
            + 'Write 1-2 sentences telling the assistant WHEN to load this skill: the tasks and kinds of requests it fits. '
            + 'Do not summarize the steps; this is a decision guide read before the skill is loaded. Write in the language of the instructions.',
        }],
        source: { kind: 'plugin', plugin: 'ta-host-skill-manager' },
      })],
    }
    const assembler = new BlockAssembler()
    for await (const chunk of llm.stream(options)) assembler.push(chunk)
    const finish = assembler.finish
    if (finish.kind !== 'stop' && finish.kind !== 'max-tokens') throw new Error(`model call ended with ${finish.kind}`)
    const text = assembler.blocks()
      .flatMap(block => block.type === 'text' ? [block.text] : [])
      .join(' ')
      .replace(/^```[a-zA-Z]*\n?/, '')
      .replace(/```\s*$/, '')
    const note = cleanDescription(text)
    if (note === '') throw new Error('the model returned an empty description')
    return note
  }
  /* jscpd:ignore-end */

  /**
   * List the skills the model can choose from.
   * @returns the managed folder and every skill, managed ones first.
   */
  @Remote('listSkills')
  async listSkills(): Promise<SkillManagerSnapshot> {
    const managed = await this.managedRows()
    const known = new Set(managed.map(row => row.name))
    const others: SkillListing[] = []
    try {
      for (const skill of await this.ctx.get('skills')?.list() ?? []) {
        if (known.has(skill.name)) continue
        others.push({
          name: skill.name,
          description: skill.description,
          source: skill.source,
          path: skill.path ?? '',
          managed: false,
          modelInvocable: skill.invocation.modelInvocable,
        })
      }
    } catch (error) {
      this.ctx.logger.warn(`skill-manager: cannot read the skill registry: ${String(error)}`)
    }
    return { root: this.root, skills: [...managed, ...others].map(row => ({ ...row, catalogTokens: catalogTokens(row) })) }
  }

  /**
   * Create a skill bundle. With no description the model writes one from the
   * instructions.
   * @param input - the skill to create.
   * @returns the new skill's name and description, or the reason it was refused.
   */
  @Remote('createSkill')
  async createSkill(input: SkillCreateInput): Promise<SkillActionResult> {
    const name = input.name.trim()
    try {
      let description = cleanDescription(input.description ?? '')
      if (description === '' && isSkillName(name) && input.body.trim() !== '') {
        description = await this.generate(name, input.body)
      }
      const rendered = renderSkill({ name, description, body: input.body })
      if ('error' in rendered) return { ok: false, error: rendered.error }
      const file = this.fileOf(name)
      // The lock file lives beside the target, so the folder must exist first.
      await mkdir(join(this.root, name), { recursive: true })
      return await withFileLock(file, async () => {
        try {
          await readFile(file)
          return { ok: false, error: `a skill named "${name}" already exists` }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        }
        await writeFileAtomic(file, rendered.text, { mode: 0o600 })
        return { ok: true, name, description }
      })
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * Remove a managed skill's folder.
   * @param input - the skill to remove.
   * @returns the removed name, or the reason nothing was removed.
   */
  @Remote('removeSkill')
  async removeSkill(input: SkillRemoveInput): Promise<SkillActionResult> {
    if (!isSkillName(input.name)) return { ok: false, error: 'invalid skill name' }
    try {
      await readFile(this.fileOf(input.name))
    } catch {
      return { ok: false, error: `skill ${input.name} is not managed here` }
    }
    try {
      await rm(join(this.root, input.name), { recursive: true, force: true })
      return { ok: true, name: input.name }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * Store a description on a managed skill: the given text, or one the model
   * writes from the skill's instructions.
   * @param input - the skill and optionally the text to store.
   * @returns the stored description, or the reason none was stored.
   */
  @Remote('describeSkill')
  async describeSkill(input: SkillDescribeInput): Promise<SkillActionResult> {
    if (!isSkillName(input.name)) return { ok: false, error: 'invalid skill name' }
    const file = this.fileOf(input.name)
    try {
      let text: string
      try {
        text = await readFile(file, 'utf8')
      } catch {
        return { ok: false, error: `skill ${input.name} is not managed here` }
      }
      let description = cleanDescription(input.description ?? '')
      if (description === '') description = await this.generate(input.name, readBody(text))
      return await withFileLock(file, async () => {
        const next = setDescription(await readFile(file, 'utf8'), description)
        if (next === undefined) return { ok: false, error: `skill ${input.name} has no frontmatter` }
        await writeFileAtomic(file, next, { mode: 0o600 })
        return { ok: true, name: input.name, description }
      })
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
}

export default SkillManagerGateway
