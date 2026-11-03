import test from 'node:test'
import assert from 'node:assert/strict'
import { loadUser, hooks, runLegacy } from '../lib/index.js'
import { profileNames } from '../lib/profile.js'
import { teamNames } from '../lib/team.js'

test('the exported loader returns a copy of the record', async () => {
  const user = await loadUser(1)
  assert.deepEqual(user, { id: 1, name: 'Ada' })
})

test('an unknown id keeps the original error text, which dashboards match on', async () => {
  await assert.rejects(() => loadUser(99), /fetchUser failed: no user 99/)
})

test('feature modules still resolve names', async () => {
  assert.deepEqual(await profileNames([1, 2]), ['Ada:profile', 'Lin:profile'])
  assert.equal((await teamNames([3])).length, 3)
})

test('configuration keys and the unrelated legacy helper are untouched', () => {
  assert.deepEqual(Object.keys(hooks), ['fetchUser', 'saveUser'])
  assert.equal(runLegacy(), 42)
})
