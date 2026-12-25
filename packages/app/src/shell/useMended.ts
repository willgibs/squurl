import { useEffect, useMemo, useState } from "react";
import type { HostServices } from "../host.ts";

/**
 * Set while the person was not told yet that part of the library could not be read and was left out
 * as it opened: what to call once they were, with whether they want to see the library as it was.
 */
export function useMended(open: boolean, host: HostServices): ((show: boolean) => void) | null {
  const [news, setNews] = useState(false);
  useEffect(() => {
    if (!open) return;
    let live = true;
    host.libraryMended?.().then(
      (leftOut) => {
        if (live) setNews(leftOut);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [open, host]);
  return useMemo(
    () =>
      news
        ? (show) => {
            setNews(false);
            host.libraryMendedTold?.(show).catch(() => {});
          }
        : null,
    [news, host],
  );
}
