import type { TransientPlace } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { useEffect, useState } from "react";

/**
 * Where the app runs from, as `app.info` says: undefined until it answers, null when the place
 * lasts (or the app could not say). Read again when the window becomes active.
 */
export function useAppPlace(client: CoreClient): TransientPlace | null | undefined {
  const [place, setPlace] = useState<TransientPlace | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    // One question at a time: a window that comes back says so twice (focus, visibility).
    let asking = false;
    const read = () => {
      if (asking) return;
      asking = true;
      client
        .call("app.info")
        .then(
          (info) => live && setPlace(info.transientPlace ?? null),
          () => live && setPlace((p) => p ?? null),
        )
        .finally(() => {
          asking = false;
        });
    };
    read();
    const again = () => {
      if (document.visibilityState === "visible") read();
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      live = false;
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [client]);
  return place;
}
