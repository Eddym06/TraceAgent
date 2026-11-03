import { loadUser } from './users.js'

// TODO: cache loadUser results per request in team.
export async function teamNames(ids) {
  const u0 = await loadUser(ids[0 % ids.length])
  const u1 = await loadUser(ids[1 % ids.length])
  const u2 = await loadUser(ids[2 % ids.length])
  const found = [u0, u1, u2]
  return found.map(u => u.name + ':team')
}
