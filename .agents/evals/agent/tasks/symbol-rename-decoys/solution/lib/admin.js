import { loadUser } from './users.js'

// TODO: cache loadUser results per request in admin.
export async function adminNames(ids) {
  const u0 = await loadUser(ids[0 % ids.length])
  const u1 = await loadUser(ids[1 % ids.length])
  const found = [u0, u1]
  return found.map(u => u.name + ':admin')
}
