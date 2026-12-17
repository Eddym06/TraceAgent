import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { remoteMethods } from '@eddym06/traceagent-typert-protocol'
import SkillManagerGateway, { catalogTokens } from '../src/index.ts'
import { readBody, readFrontmatter, setDescription } from '../src/skill-file.ts'

const EXISTING = `---
name: pdf-tools
description: >-
  Fills and merges PDF files.
  Use for any PDF task.
license: MIT
---

# PDF tools

Step one.
`

const contexts: Context[] = []
const directories: string[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(directories.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

async function harness(withExisting = true) {
  const root = await mkdtemp(join(tmpdir(), 'skill-manager-'))
  directories.push(root)
  if (withExisting) {
    await mkdir(join(root, 'pdf-tools'))
    await writeFile(join(root, 'pdf-tools', 'SKILL.md'), EXISTING)
  }
  const ctx = new Context()
  contexts.push(ctx)
  ctx.provide('skills', {
    list: async () => [
      { name: 'pdf-tools', description: 'shadowed', source: 'user-ta', provider: 'filesystem', invocation: { modelInvocable: true, userInvocable: true } },
      { name: 'badge', description: 'Adds badges.', source: 'bundled', path: '/x/badge.md', provider: 'bundled', invocation: { modelInvocable: true, userInvocable: false } },
    ],
  })
  await ctx.plugin(SkillManagerGateway, { skillsRoot: root })
  return { gateway: ctx.get('skillManager') as SkillManagerGateway, root }
}

describe('skill-file', () => {
  it('reads folded descriptions and the body', () => {
    expect(readFrontmatter(EXISTING)).toEqual({ name: 'pdf-tools', description: 'Fills and merges PDF files. Use for any PDF task.' })
    expect(readBody(EXISTING)).toBe('# PDF tools\n\nStep one.')
  })

  it('replaces a folded description and keeps every other line', () => {
    const next = setDescription(EXISTING, 'New text') ?? ''
    expect(next).toContain('description: \'New text\'')
    expect(next).toContain('license: MIT')
    expect(next).not.toContain('Fills and merges')
    expect(readBody(next)).toBe(readBody(EXISTING))
  })
})

describe('catalogTokens', () => {
  const row = { name: 'a', description: 'x', source: 'user-ta', path: '', managed: true, modelInvocable: true }

  it('counts the catalog line with its description folded to one line', () => {
    expect(catalogTokens({ ...row, description: '  one\n  two  ' })).toBe(Math.ceil('- `a`: one two'.length / 4))
  })

  it('caps a long description the way the catalog does', () => {
    expect(catalogTokens({ ...row, description: 'w'.repeat(900) })).toBe(Math.ceil(('- `a`: '.length + 500) / 4))
  })

  it('costs nothing for a skill the model cannot load', () => {
    expect(catalogTokens({ ...row, modelInvocable: false })).toBe(0)
  })
})

describe('SkillManagerGateway', () => {
  it('publishes the four skill methods', async () => {
    const { gateway } = await harness()
    expect(remoteMethods(gateway).map(entry => entry.method).sort()).toEqual(['createSkill', 'describeSkill', 'listSkills', 'removeSkill'])
  })

  it('lists managed skills first and other sources read-only without duplicates', async () => {
    const { gateway, root } = await harness()
    const snapshot = await gateway.listSkills()
    expect(snapshot.root).toBe(root)
    expect(snapshot.skills.map(skill => [skill.name, skill.managed])).toEqual([['pdf-tools', true], ['badge', false]])
    expect(snapshot.skills[0]?.description).toBe('Fills and merges PDF files. Use for any PDF task.')
    expect(snapshot.skills.map(skill => skill.catalogTokens)).toEqual([
      Math.ceil('- `pdf-tools`: Fills and merges PDF files. Use for any PDF task.'.length / 4),
      Math.ceil('- `badge`: Adds badges.'.length / 4),
    ])
  })

  it('creates, describes, and removes a skill', async () => {
    const { gateway, root } = await harness(false)
    const managedNames = async () => (await gateway.listSkills()).skills.filter(skill => skill.managed).map(skill => skill.name)
    expect(await managedNames()).toEqual([])
    const created = await gateway.createSkill({ name: 'release-notes', description: 'Writes release notes.', body: 'Do the thing.' })
    expect(created).toEqual({ ok: true, name: 'release-notes', description: 'Writes release notes.' })
    expect(await readFile(join(root, 'release-notes', 'SKILL.md'), 'utf8')).toContain('Do the thing.')
    expect((await gateway.createSkill({ name: 'release-notes', description: 'x', body: 'y' })).error).toContain('already exists')
    expect(await gateway.describeSkill({ name: 'release-notes', description: 'Changelog helper.' })).toMatchObject({ ok: true, description: 'Changelog helper.' })
    expect((await gateway.listSkills()).skills[0]).toMatchObject({ name: 'release-notes', description: 'Changelog helper.', managed: true })
    expect(await managedNames()).toEqual(['release-notes'])
    expect(await gateway.removeSkill({ name: 'release-notes' })).toEqual({ ok: true, name: 'release-notes' })
    expect(await managedNames()).toEqual([])
  })

  it('refuses invalid names, empty instructions, and paths outside the folder', async () => {
    const { gateway } = await harness(false)
    expect((await gateway.createSkill({ name: 'Bad Name', description: 'x', body: 'y' })).ok).toBe(false)
    expect((await gateway.createSkill({ name: 'ok-name', description: 'x', body: '  ' })).error).toContain('instructions')
    expect((await gateway.removeSkill({ name: '../etc' })).ok).toBe(false)
    expect((await gateway.removeSkill({ name: 'missing' })).error).toContain('not managed')
    expect((await gateway.describeSkill({ name: '..' })).ok).toBe(false)
  })

  it('reports a missing model instead of throwing when no description is given', async () => {
    const { gateway } = await harness(false)
    const result = await gateway.createSkill({ name: 'no-desc', body: 'Instructions.' })
    expect(result.ok).toBe(false)
    expect(result.error).toContain('no default model')
  })
})
