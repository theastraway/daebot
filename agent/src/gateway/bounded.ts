// Per-user caches and counters must not grow with the number of people who ever used this gateway. capSet keeps a Map at most `cap`
// entries by dropping the least recently written ones (a Map iterates in insertion order; re-setting a key moves it to the end).
// Use it only for things that are safe to forget: caches that refetch, rate counters, nudge and warning memories.

/** Sets k to v as the newest entry and trims the oldest entries until the map holds at most `cap`. */
export function capSet<K, V>(m: Map<K, V>, k: K, v: V, cap: number): void {
  m.delete(k);
  m.set(k, v);
  while (m.size > cap) {
    const first = m.keys().next();
    if (first.done) break;
    m.delete(first.value);
  }
}

/** Default sizes: one entry per signed-in user for caches, more for per-thing memories. */
export const USER_CACHE_CAP = 5_000;
export const THING_CACHE_CAP = 20_000;
