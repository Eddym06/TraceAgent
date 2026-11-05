import { fetchUser } from './users.js'

// TODO: cache fetchUser results per request in admin.
export async function adminNames(ids) {
  const u0 = await fetchUser(ids[0 % ids.length])
  const u1 = await fetchUser(ids[1 % ids.length])
  const found = [u0, u1]
  return found.map(u => u.name + ':admin')
}
