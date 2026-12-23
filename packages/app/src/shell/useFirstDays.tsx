// When the ways in stand at the foot of the library's page (FirstDays.tsx): from the first item on,
// until there are a dozen or the person closes them. Either ends it for good in that library, also
// when it is nearly empty again later.
import { type ReactElement, type RefObject, useEffect, useMemo } from "react";
import { usePart } from "../lazy.ts";
import { PREFERENCES, perLibrary, usePreference } from "../preferences.ts";
import { smallPart } from "./parts.ts";

/** A library that holds this many has found its ways in. */
export const FIRST_DAYS_UNTIL = 12;

export function useFirstDays(o: {
  /** The person's own library; undefined until it is known, and while the samples show. */
  library: { id: string; itemCount: number } | undefined;
  /** All shows, with nothing left out of it, and its cards are here. */
  inAll: boolean;
  area: RefObject<HTMLElement | null>;
  onBrowser(): void;
  onFolder(): void;
  /** Closed: focus goes back to the cards. */
  onClosed(): void;
}): ReactElement | null {
  const { id, itemCount = 0 } = o.library ?? {};
  const [over, setOver] = usePreference(
    useMemo(() => perLibrary(PREFERENCES.firstDaysOver, id ?? "none"), [id]),
  );
  const enough = id !== undefined && itemCount >= FIRST_DAYS_UNTIL;
  useEffect(() => {
    if (enough && !over) setOver(true);
  }, [enough, over, setOver]);
  const here = o.inAll && id !== undefined && itemCount > 0 && !enough && !over;
  const FirstDays = usePart(smallPart, here)?.FirstDays;
  if (!here || !FirstDays) return null;
  return (
    <FirstDays
      area={o.area}
      onBrowser={o.onBrowser}
      onFolder={o.onFolder}
      onClose={() => {
        setOver(true);
        o.onClosed();
      }}
    />
  );
}
