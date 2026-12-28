// The pairing panel over the window: one pending request at a time, oldest first. A later
// request waits until the one shown is answered or closed. Escape closes without answering; the
// request stays pending and comes back when the window next becomes active.
import type { PairingRequest, PairingRequestID } from "@squurl/api/types";
import type { PairingLevel, PairingStore } from "@squurl/data";
import { cleanUntrustedText, PairingPanel } from "@squurl/ui";
import { type ReactElement, useEffect, useRef, useState } from "react";
import type { HostServices } from "../host.ts";
import { usePairingSnapshot } from "./pairingStore.ts";

/**
 * While a request is shown, the list is read again this often (window visible only), so the
 * panel closes when its request has gone even if no event announced it. Nothing is read on a
 * timer while no panel is shown: events, reconnects and focus bring new requests.
 */
export const PAIRING_RECHECK_MS = 2000;

export interface PairingPromptProps {
  /** The shell's pairing store, shared with Settings; null until it exists. */
  store: PairingStore | null;
  /** The icon of the app that started the asking program (`HostServices.appIcon`). */
  icon?: HostServices["appIcon"] | undefined;
  /** Shows a failure the app's usual way (a toast). */
  onError: (message: string) => void;
  /** Says that an app is connected: the panel only goes, which nobody hears. */
  announce: (text: string) => void;
  /** Clock for the 500 ms arming; tests control it. */
  now?: () => number;
}

function message(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return String(error);
}

export function PairingPrompt({
  store,
  icon,
  onError,
  announce,
  now,
}: PairingPromptProps): ReactElement | null {
  const snap = usePairingSnapshot(store);
  // The request on screen. It stays set through the exit motion, so the panel never swaps one
  // app's name for another's while open: the next request opens a fresh panel.
  const [shown, setShown] = useState<PairingRequest | null>(null);
  const [level, setLevel] = useState<PairingLevel>("read");
  const current = snap?.current ?? null;

  useEffect(() => {
    if (!shown && current) {
      setShown(current);
      setLevel("read");
    }
  }, [shown, current]);

  // The window became active: dismissed requests come back, and the list is read again.
  useEffect(() => {
    if (!store) return;
    const onFocus = () => void store.reactivate();
    const onVisible = () => {
      if (document.visibilityState === "visible") void store.reactivate();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [store]);

  // A panel never outlives its request: read the list on a slow timer while one is shown.
  const showing = current?.requestId ?? null;
  useEffect(() => {
    if (!store || !showing) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void store.poll();
    }, PAIRING_RECHECK_MS);
    return () => clearInterval(timer);
  }, [store, showing]);

  // What Escape dismisses, kept current on every render for the listener below.
  const open = !!shown && current?.requestId === shown.requestId;
  const busy = !!shown && snap?.answering === shown.requestId;
  const dismissable = useRef<{ id: PairingRequestID; busy: boolean } | null>(null);
  dismissable.current = store && shown && open ? { id: shown.requestId, busy } : null;

  // Escape always reaches a panel that is on screen. For a frame or two after it appears, focus is
  // still where it was (Settings' heading), and Settings' dialog stops the key before the panel's
  // own listener hears it. So while the panel is up and focus has not reached it yet, the key is
  // the panel's here, first, at the window: it dismisses (never answers), and nothing else sees it.
  useEffect(() => {
    if (!store) return;
    const onKey = (e: KeyboardEvent) => {
      const at = dismissable.current;
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229 || !at) return;
      const popup = document.querySelector(".sq-pairing");
      if (!popup?.isConnected) return;
      if (e.target instanceof Node && popup.contains(e.target)) return; // the panel's own path
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!at.busy) store.dismiss(at.id);
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [store]);

  if (!store || !shown) return null;
  const name = cleanUntrustedText(shown.name) || shown.label;
  const id = shown.requestId;

  return (
    <PairingPanel
      open={open}
      appName={shown.name}
      kind={shown.kind}
      icon={shown.app && icon?.(shown.app)}
      path={shown.executablePath ?? null}
      nameInUse={shown.nameInUse === true}
      level={level}
      onLevelChange={setLevel}
      busy={busy}
      requestKey={id}
      {...(now ? { now } : {})}
      onAllow={(l) => {
        store
          .answer(id, { allow: true, level: l })
          .then(() => announce(`${name} is connected`))
          .catch((e: unknown) => onError(`Could not allow ${name}: ${message(e)}`));
      }}
      onDecline={() => {
        store
          .answer(id, { allow: false })
          .catch((e: unknown) => onError(`Could not decline ${name}: ${message(e)}`));
      }}
      onDismiss={() => store.dismiss(id)}
      onClosed={() => setShown(null)}
    />
  );
}
