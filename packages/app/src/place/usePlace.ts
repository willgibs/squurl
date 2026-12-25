import type { EarlierLibrary, LibraryPlace } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { useEffect, useState } from "react";

export interface WhereItIs {
  place: LibraryPlace;
  /** The libraries that were left for another, the last first. */
  earlier: readonly EarlierLibrary[];
}

export interface PlaceNow {
  /** Null until it is known, and where nobody says it (a core without `place.get`). */
  now: WhereItIs | null;
  /**
   * Counts the libraries that came and went. What was drawn from one is over with it: the window
   * begins again with the next, which can be another library.
   */
  turn: number;
  /** It was open in this window and is closed by Squurl, which says why: it did not fail to open. */
  wasOpen: boolean;
}

export const UNKNOWN: PlaceNow = { now: null, turn: 0, wasOpen: false };

/**
 * What follows from hearing where the library is: a new turn when it opened or went. An event can be
 * missed, and then one that is open at another place is all that tells of it.
 */
export function heard(before: PlaceNow, now: WhereItIs): PlaceNow {
  const was = before.now?.place;
  const [wasOpen, isOpen] = [was?.state === "open", now.place.state === "open"];
  const changed =
    was !== undefined &&
    (wasOpen !== isOpen || (isOpen && was.displayPath !== now.place.displayPath));
  // Squurl says that it is on its way when it closes it, before it says why.
  const isClosing = now.place.state === "failed" || now.place.state === "opening";
  return {
    now,
    turn: changed ? before.turn + 1 : before.turn,
    wasOpen: isClosing && (wasOpen || before.wasOpen),
  };
}

/** Where the library is, asked once and followed from then on. */
export function usePlace(client: CoreClient): PlaceNow {
  const [state, setState] = useState(UNKNOWN);
  useEffect(() => {
    let live = true;
    // An answer that was on its way when a change was told is older than that.
    let told = false;
    const off = client.subscribe((event) => {
      if (event.event !== "place.changed") return;
      told = true;
      setState((before) => heard(before, { place: event.place, earlier: event.earlier ?? [] }));
    });
    const ask = () => {
      told = false;
      client.call("place.get", {}).then(
        ({ place, earlier }) => {
          if (live && !told) setState((before) => heard(before, { place, earlier: earlier ?? [] }));
        },
        () => {},
      );
    };
    ask();
    const offReconnect = client.onReconnect?.(ask);
    return () => {
      live = false;
      off();
      offReconnect?.();
    };
  }, [client]);
  return state;
}

/** The core refused because no library is open, and `place.get` says why: no failure to show. */
export function isAway(error: unknown): boolean {
  const e = error as { code?: string; error?: { details?: { reason?: unknown } } } | null;
  const reason = e?.code === "LIBRARY_LOCKED" ? e.error?.details?.reason : undefined;
  return reason === "disk_away" || reason === "not_there" || reason === "moving";
}
