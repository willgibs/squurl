// The names of the folders that were brought in, for the Activity page: the history has only their
// number, and the core forgets a move soon after its end. The window hears of every move while it is
// open and keeps these for as long as the history keeps the row. A preference of the window, per
// library, which no agent and no command line can read; names only, never a path.
import { ACTIVITY_KEEP_DAYS } from "@squurl/api/limits";
import type { Move } from "@squurl/api/types";
import { cleanUntrustedText } from "@squurl/ui";
import { useEffect, useMemo, useState } from "react";
import { PREFERENCES, perLibrary, usePreference } from "../preferences.ts";
import { useEvent } from "../shell/hooks.ts";

/** The batch, when it began, how many folders were given, whether it is an Eagle library, and names. */
export type Brought = readonly [
  batch: string,
  at: number,
  given: number,
  eagle: boolean,
  ...names: string[],
];

/** Those a sentence names; of more folders it says the first and how many more. */
const NAMED = 2;
export const BROUGHT_MOST = 50;
/** The Mac app keeps no more of one preference than 16 KB, which long names can come to. */
const BYTES_MOST = 16_000;
const bytes = (list: readonly Brought[]) => new TextEncoder().encode(JSON.stringify(list)).length;
const KEPT_MS = ACTIVITY_KEEP_DAYS * 86_400_000;

const living = (list: readonly Brought[], now: number): readonly Brought[] => {
  const alive = list.filter(([, at]) => now - at < KEPT_MS);
  return alive.length === list.length ? list : alive;
};

/** `list` once a move is heard of. One being taken back can have lost its names, and is known. */
export function withMove(list: readonly Brought[], move: Move, now: number): readonly Brought[] {
  const { batchId, startedAt, names, given, from, back, state } = move;
  if (!startedAt || back || state === "taking_back" || list.some(([id]) => id === batchId))
    return living(list, now);
  const clean = names.slice(0, NAMED).map((name) => cleanUntrustedText(name, 44));
  if (!clean.every(Boolean)) return living(list, now);
  const one: Brought = [batchId, Date.parse(startedAt), given, from === "eagle", ...clean];
  let kept = living([one, ...list], now).slice(0, BROUGHT_MOST);
  while (bytes(kept) > BYTES_MOST) kept = kept.slice(0, -1);
  return kept;
}

/** What the open library's moves brought in, by batch, and what keeps another. */
export function useBrought(ownId: string | undefined) {
  // Kept while the samples show in its place.
  const [libraryId, setLibraryId] = useState(ownId);
  if (ownId && ownId !== libraryId) setLibraryId(ownId);
  const [list, store] = usePreference(
    useMemo(() => perLibrary(PREFERENCES.brought, libraryId ?? "none"), [libraryId]),
  );
  const keep = useEvent((next: readonly Brought[]) => {
    if (libraryId && next !== list) store(next);
  });
  const remember = useEvent((move: Move) => keep(withMove(list, move, Date.now())));
  // Gone with the rows, also when nothing is brought in any more.
  useEffect(() => {
    if (libraryId) keep(living(list, Date.now()));
  }, [libraryId, list, keep]);
  const brought = useMemo(
    () =>
      new Map(
        list.map(([batch, , given, eagle, ...names]) => [
          batch,
          { given, names, ...(eagle ? { from: "eagle" as const } : {}) },
        ]),
      ),
    [list],
  );
  return { brought, remember };
}
