import { db } from './db.js'

// fetchUser: loads one user record by id. Every feature module goes through it.
export async function fetchUser(id) {
  const user = db.get(id)
  if (!user) throw new Error('fetchUser failed: no user ' + id)
  return { ...user }
}
