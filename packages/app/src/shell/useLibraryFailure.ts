import type { LibraryStore } from "@squurl/data";
import { useEffect, useMemo, useState } from "react";
import type { HostServices, LibraryFailure } from "../host.ts";
import { addedWords } from "./details.ts";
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
): Pick<ErrorStateProps, "onRetry" | "retrying" | "onReveal" | "copy"> {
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
  const [copyDate, setCopyDate] = useState<string | null>(null);
  useEffect(() => {
    setFailure(null);
    setCopyDate(null);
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
        if (live) setCopyDate(copies[0]?.date ?? null);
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
  const copy = useMemo(
    () =>
      copyDate && openLibraryCopy
        ? { when: addedWords(copyDate), onOpen: () => openLibraryCopy(copyDate) }
        : undefined,
    [copyDate, openLibraryCopy],
  );
  return { onRetry, retrying, onReveal, copy };
}
