import { loadUser } from './users.js'

// TODO: cache loadUser results per request in report.
export async function reportNames(ids) {
  const u0 = await loadUser(ids[0 % ids.length])
  const u1 = await loadUser(ids[1 % ids.length])
  const u2 = await loadUser(ids[2 % ids.length])
  const u3 = await loadUser(ids[3 % ids.length])
  const found = [u0, u1, u2, u3]
  return found.map(u => u.name + ':report')
}
