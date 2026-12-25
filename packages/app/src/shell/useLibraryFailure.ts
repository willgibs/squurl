import type { LibraryStore } from "@squurl/data";
import { useEffect, useMemo, useState } from "react";
import type { HostServices, LibraryCopy, LibraryFailure } from "../host.ts";
import { usePart } from "../lazy.ts";
import type { DamagedChoice } from "../place/useChoice.ts";
import { smallPart } from "./parts.ts";
import type { ErrorStateProps } from "./States.tsx";

/**
 * A library that did not open: what its error screen offers. "Try Again" starts the app again where
 * the host can (the library is opened once per launch), and stays busy until the window closes; a
 * damaged library has the newest copy that passes the check, and its place shown in Finder.
 */
export function useLibraryFailure(
  failed: boolean,
  store: LibraryStore | null,
  host: HostServices,
): {
  onRetry(): void;
  /** What the screen offers, and its words where they are not those of this library. */
  offers: Pick<ErrorStateProps, "retrying" | "onReveal" | "copy" | "onBack" | "others"> & {
    message?: string;
  };
  /** Another library was chosen there, and is damaged as well: its copy is offered until they go back. */
  onDamaged(choice: DamagedChoice | null): void;
} {
  const [retrying, setRetrying] = useState(false);
  const { relaunch, revealLibrary, openLibraryCopy } = host;
  const onRetry = () => {
    if (!relaunch) void store?.retry();
    else if (!retrying) {
      setRetrying(true);
      relaunch().catch(() => setRetrying(false));
    }
  };

  const [failure, setFailure] = useState<LibraryFailure | null>(null);
  const [newest, setNewest] = useState<LibraryCopy | null>(null);
  const [chosen, setChosen] = useState<DamagedChoice | null>(null);
  useEffect(() => {
    setFailure(null);
    setNewest(null);
    setChosen(null);
    if (!failed) return;
    let live = true;
    host.libraryFailure?.().then(
      (found) => {
        if (live) setFailure(found ?? null);
      },
      () => {},
    );
    host.libraryCopies?.().then(
      (copies) => {
        if (live) setNewest(copies[0] ?? null);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [failed, host]);

  // Whenever something is at the library's place: not after a library that could not be made.
  const onReveal = useMemo(
    () =>
      revealLibrary && failure && failure.reason !== "not-created"
        ? () => void revealLibrary().catch(() => {})
        : undefined,
    [failure, revealLibrary],
  );
  // Its words come while the copies are looked through.
  const offeredCopy = usePart(smallPart, failed)?.offeredCopy;
  const copy = useMemo(
    () =>
      (newest && openLibraryCopy && offeredCopy?.(newest, () => openLibraryCopy(newest.date))) ||
      undefined,
    [newest, openLibraryCopy, offeredCopy],
  );
  const offers = chosen
    ? { ...chosen, onBack: () => setChosen(null) }
    : { retrying, onReveal, copy };
  return { onRetry, offers, onDamaged: setChosen };
}
