import { fetchUser } from './users.js'

// TODO: cache fetchUser results per request in billing.
export async function billingNames(ids) {
  const u0 = await fetchUser(ids[0 % ids.length])
  const u1 = await fetchUser(ids[1 % ids.length])
  const u2 = await fetchUser(ids[2 % ids.length])
  const found = [u0, u1, u2]
  return found.map(u => u.name + ':billing')
}
