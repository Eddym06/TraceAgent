/**
 * Guard for the coverage-debt list: entries must name real source files the
 * coverage include measures, stay sorted and unique, and the list may never
 * grow past its recorded limit, so new code cannot be parked here.
 */

import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { COVERAGE_DEBT_LIMIT, coverageDebtFiles } from './coverage-debt.ts'

const root = resolve(import.meta.dirname, '..')
const measured = /^packages\/[^/]+\/[^/]+\/src\/.+\.tsx?$/

describe('coverage debt list', () => {
  it('never grows past its recorded limit', () => {
    expect(coverageDebtFiles.length).toBeLessThanOrEqual(COVERAGE_DEBT_LIMIT)
  })

  it('names each file once, in sorted order', () => {
    expect(new Set(coverageDebtFiles).size).toBe(coverageDebtFiles.length)
    expect([...coverageDebtFiles].sort()).toEqual(coverageDebtFiles)
  })

  it.each(coverageDebtFiles)('%s is a measured source file that still exists', (file) => {
    expect(file).toMatch(measured)
    expect(existsSync(resolve(root, file))).toBe(true)
  })
})
