import { fetchUser } from './users.js'

// TODO: cache fetchUser results per request in report.
export async function reportNames(ids) {
  const u0 = await fetchUser(ids[0 % ids.length])
  const u1 = await fetchUser(ids[1 % ids.length])
  const u2 = await fetchUser(ids[2 % ids.length])
  const u3 = await fetchUser(ids[3 % ids.length])
  const found = [u0, u1, u2, u3]
  return found.map(u => u.name + ':report')
}
