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
 * Nothing in the contract announces a new pairing request (`client.presence` is about paired
 * clients), so the list is also read on a timer while the window is visible, but only while the
 * service answers it. A later lane replaces the timer with an event.
 */
export const PAIRING_POLL_MS = 2000;

export interface Pairing {
  store: PairingStore | null;
  snap: PairingSnapshot | null;
}

/**
 * The pairing store for a client, created in an effect so StrictMode gets a live one. The shell
 * owns it, so Settings can ask the panel to show a waiting request; null makes no store.
 */
export function usePairing(client: CoreClient | null): Pairing {
  const [store, setStore] = useState<PairingStore | null>(null);
  useEffect(() => {
    if (!client) return;
    const s = new PairingStore(client);
    setStore(s);
    void s.start();
    return () => s.dispose();
  }, [client]);
  const snap = useSyncExternalStore(
    store ? store.subscribe : noop,
    () => store?.getSnapshot() ?? null,
    () => store?.getSnapshot() ?? null,
  );
  return { store, snap };
}

export interface PairingPromptProps {
  client: CoreClient;
  /** The shell's pairing store, shared with Settings; without it the prompt makes its own. */
  pairing?: Pairing;
  /** Shows a failure the app's usual way (a toast). */
  onError: (message: string) => void;
  /** Reads the pending list this often while the window is visible; 0 never. */
  pollMs?: number;
  /** Clock for the 500 ms arming; tests control it. */
  now?: () => number;
}

function message(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return String(error);
}

export function PairingPrompt({
  client,
  pairing,
  onError,
  pollMs = PAIRING_POLL_MS,
  now,
}: PairingPromptProps): ReactElement | null {
  const own = usePairing(pairing ? null : client);
  const { store, snap } = pairing ?? own;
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

  useEffect(() => {
    if (!store || pollMs <= 0) return;
    const timer = setInterval(() => {
      // Skipped while the service refuses the list (a core without it): see PairingStore.poll.
      if (document.visibilityState === "visible") void store.poll();
    }, pollMs);
    return () => clearInterval(timer);
  }, [store, pollMs]);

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
