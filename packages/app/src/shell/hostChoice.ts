// A choice about the whole app that the host carries out (Settings › General, and the palette): kept
// once the host has taken it; a refusal changes nothing and is not retried. Boot gave the host the
// stored one before the first render. The same choice made again while the host answers (a double
// click, a held key) asks it only once.
import { useCallback, useRef } from "react";
import { type Preference, usePreference } from "../preferences.ts";

/** What is chosen, and how to choose another; without `give`, in a browser, it is only kept. */
export function useHostChoice<T>(
  preference: Preference<T>,
  give: ((next: T) => Promise<void>) | undefined,
): [T, (next: T) => void] {
  const [chosen, keep] = usePreference(preference);
  const asking = useRef<{ next: T } | null>(null);
  const choose = useCallback(
    (next: T) => {
      if (!give) return keep(next);
      if (asking.current?.next === next) return;
      const mine = { next };
      asking.current = mine;
      const settle = () => {
        if (asking.current === mine) asking.current = null;
      };
      give(next).then(() => {
        settle();
        keep(next);
      }, settle);
    },
    [give, keep],
  );
  return [chosen, choose];
}
