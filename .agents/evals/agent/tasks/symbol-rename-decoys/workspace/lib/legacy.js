// A self-contained helper from before the directory module existed. Its local fetchUser is unrelated.
export function run() {
  const fetchUser = x => x * 2
  return fetchUser(21)
}
