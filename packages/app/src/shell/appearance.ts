// The whole app's appearance (Settings › General, and the palette's Appearance commands): kept
// once the host has taken it; a refusal changes nothing and is not retried. Boot gave the host the
// stored one before the first render. The same choice made again while the host answers (a double
// click, a held key) asks it only once.
import { useCallback, useRef } from "react";
import type { Appearance, HostServices } from "../host.ts";
import { PREFERENCES, usePreference } from "../preferences.ts";

export function useAppearance(
  setAppearance: HostServices["setAppearance"],
): [Appearance, (next: Appearance) => void] {
  const [appearance, keep] = usePreference(PREFERENCES.appearance);
  const asking = useRef<Appearance | null>(null);
  const choose = useCallback(
    (next: Appearance) => {
      if (!setAppearance) return keep(next);
      if (asking.current === next) return;
      asking.current = next;
      const settle = () => {
        if (asking.current === next) asking.current = null;
      };
      setAppearance(next).then(() => {
        settle();
        keep(next);
      }, settle);
    },
    [setAppearance, keep],
  );
  return [appearance, choose];
}
