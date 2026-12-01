// The pairing panel over the window: one pending request at a time, oldest first. A later
// request waits until the one shown is answered or closed. Escape closes without answering; the
// request stays pending and comes back when the window next becomes active.
import type { PairingRequest } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { type PairingLevel, type PairingSnapshot, PairingStore } from "@squurl/data";
import { cleanUntrustedText, PairingPanel } from "@squurl/ui";
import { type ReactElement, useEffect, useState, useSyncExternalStore } from "react";

const noop = () => () => {};

/**
 * The pairing store for a client, created in an effect so StrictMode gets a live one; null makes
 * no store. The shell owns one, so Settings can ask the panel to show a waiting request, and
 * does not subscribe to it: only the prompt and an open Settings re-render when it changes.
 */
/**
 * While a request is shown, the list is read again this often (window visible only), so the
 * panel closes when its request has gone even if no event announced it. Nothing is read on a
 * timer while no panel is shown: events, reconnects and focus bring new requests.
 */
export const PAIRING_RECHECK_MS = 2000;

export function usePairingStore(client: CoreClient | null): PairingStore | null {
  const [store, setStore] = useState<PairingStore | null>(null);
  useEffect(() => {
    if (!client) return;
    const s = new PairingStore(client);
    setStore(s);
    void s.start();
    return () => {
      s.dispose();
      setStore(null);
    };
  }, [client]);
  return store;
}

/** A pairing store's snapshot, or null without one. */
export function usePairingSnapshot(store: PairingStore | null): PairingSnapshot | null {
  return useSyncExternalStore(
    store ? store.subscribe : noop,
    () => store?.getSnapshot() ?? null,
    () => store?.getSnapshot() ?? null,
  );
}

/** The pairing store for a client and its snapshot. */
export function usePairing(client: CoreClient): {
  store: PairingStore | null;
  snap: PairingSnapshot | null;
} {
  const store = usePairingStore(client);
  return { store, snap: usePairingSnapshot(store) };
}

export interface PairingPromptProps {
  client: CoreClient;
  /** The shell's pairing store, shared with Settings; left out, the prompt makes its own. */
  store?: PairingStore | null;
  /** Shows a failure the app's usual way (a toast). */
  onError: (message: string) => void;
  /** Clock for the 500 ms arming; tests control it. */
  now?: () => number;
}

function message(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return String(error);
}

export function PairingPrompt({
  client,
  store: shared,
  onError,
  now,
}: PairingPromptProps): ReactElement | null {
  const own = usePairingStore(shared === undefined ? client : null);
  const store = shared === undefined ? own : shared;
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

  if (!store || !shown) return null;
  const open = current?.requestId === shown.requestId;
  const name = cleanUntrustedText(shown.name) || shown.label;
  const id = shown.requestId;

  return (
    <PairingPanel
      open={open}
      appName={shown.name}
      kind={shown.kind}
      path={shown.executablePath ?? null}
      nameInUse={shown.nameInUse === true}
      level={level}
      onLevelChange={setLevel}
      busy={snap?.answering === id}
      requestKey={id}
      {...(now ? { now } : {})}
      onAllow={(l) => {
        store
          .answer(id, { allow: true, level: l })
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
