/**
 * Which of so many things are taken: the one held, with the others chosen if it is one of them; with
 * none held the chosen, and with none chosen all.
 */
export function takes(
  count: number,
  chosen: ReadonlySet<number>,
  held: number | null,
): readonly number[] {
  if (held !== null && !chosen.has(held)) return [held];
  return [...Array(count).keys()].filter((i) => chosen.size === 0 || chosen.has(i));
}
