import type { TransientPlace } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { Button } from "@squurl/ui";
import { type ReactElement, useEffect, useId, useState } from "react";
import { PLACE_TEXT, PLACE_TITLE } from "./messages.ts";

/**
 * The card at the foot of the rail while the app runs from a temporary place (board R11-4, w4):
 * quiet, never dismissed, the same words for every kind of place. "Show in Finder" shows the app
 * so the person can drag it to Applications; it is absent where the host cannot show it.
 */
export function PlaceNote({ onShow }: { onShow?: (() => void) | undefined }): ReactElement {
  const id = useId();
  return (
    <div className="sq-shell-place">
      <p id={`${id}-title`} className="sq-shell-place-title">
        {PLACE_TITLE}
      </p>
      <p id={`${id}-text`} className="sq-shell-place-text">
        {PLACE_TEXT}
      </p>
      {onShow ? (
        <Button size="sm" onClick={onShow} aria-describedby={`${id}-title ${id}-text`}>
          Show in Finder
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Where the app runs from, as `app.info` says: undefined until it answers, null when the place
 * lasts (or the app could not say). Read again when the window becomes active.
 */
export function useAppPlace(client: CoreClient): TransientPlace | null | undefined {
  const [place, setPlace] = useState<TransientPlace | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    const read = () =>
      client.call("app.info").then(
        (info) => live && setPlace(info.transientPlace ?? null),
        () => live && setPlace((p) => p ?? null),
      );
    void read();
    const again = () => {
      if (document.visibilityState === "visible") void read();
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
