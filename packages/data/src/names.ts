// Finding things by a typed name: the one rule of every list that is searched by typing.

/**
 * The entries whose name matches `text`, best first, at most `max`: the name itself, then names
 * that start with it, then names with a word that starts with it, then names that contain it. Ties
 * keep the list's order. Case and accents are ignored. Nothing typed matches nothing.
 */
export function matchByName<T>(
  list: readonly T[],
  text: string,
  names: (entry: T) => readonly string[],
  max = Number.POSITIVE_INFINITY,
): T[] {
  const needle = fold(text.trim());
  if (!needle) return [];
  const scored: { entry: T; score: number; at: number }[] = [];
  list.forEach((entry, at) => {
    let best = NONE;
    for (const name of names(entry)) best = Math.min(best, score(fold(name), needle));
    if (best < NONE) scored.push({ entry, score: best, at });
  });
  scored.sort((a, b) => a.score - b.score || a.at - b.at);
  return scored.slice(0, max).map((s) => s.entry);
}

function fold(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

const NONE = 4;

function score(name: string, needle: string): number {
  if (name.startsWith(needle)) return name.length === needle.length ? 0 : 1;
  let at = name.indexOf(needle);
  if (at < 0) return NONE;
  for (; at >= 0; at = name.indexOf(needle, at + 1))
    if (!/[\p{L}\p{N}]/u.test(name[at - 1] ?? "")) return 2;
  return 3;
}
