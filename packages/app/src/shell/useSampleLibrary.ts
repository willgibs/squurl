// The sample library opened at run time (round 14, R14-2, decisions 5 to 13): the window's
// library client swaps to a fresh in-window sample core and back, while the person's own library
// stays open underneath. The host makes the core (`HostServices.sampleLibrary`); this file only
// holds it, so nothing here imports a transport.
import type { CoreClient } from "@squurl/core-client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { HostServices, SampleSession } from "../host.ts";
import { SAMPLE_FAILED } from "./firstLaunch.ts";

/**
 * The samples' host: their pictures, and nothing that reaches a file (their saves have none): no
 * Quick Look, no drag out, no Finder and no file rows in the card's menu (decision 13).
 */
export function samplesHost(host: HostServices, session: SampleSession): HostServices {
  const {
    quickLook: _quickLook,
    closeQuickLook: _closeQuickLook,
    dragOut: _dragOut,
    reveal: _reveal,
    revealItems: _revealItems,
    copyPicture: _copyPicture,
    openFile: _openFile,
    defaultApp: _defaultApp,
    share: _share,
    ...rest
  } = host;
  return { ...rest, mediaUrl: session.mediaUrl };
}

export interface SampleRun {
  /** The open samples; null while the person's own library shows. */
  session: SampleSession | null;
  /** The samples can open here (the Mac app with the real core). */
  offered: boolean;
  open(): void;
  leave(): void;
}

/**
 * Opens and leaves the samples. They show once their core answers; one that does not start
 * leaves the window on the person's library and says so. `swapped` runs in the same update as
 * the swap (true as the samples show, false as they go), so the window resets with the client.
 */
export function useSampleLibrary(
  host: HostServices,
  swapped: (open: boolean) => void,
  failed: (title: string) => void,
): SampleRun {
  const make = host.sampleLibrary;
  const [session, setSession] = useState<SampleSession | null>(null);
  const current = useRef<SampleSession | null>(null);
  const opening = useRef(false);
  const alive = useRef(true);
  const now = useRef({ swapped, failed });
  now.current = { swapped, failed };
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      current.current?.close();
      current.current = null;
    };
  }, []);
  const open = useCallback(() => {
    if (!make || current.current || opening.current) return;
    opening.current = true;
    let started: SampleSession;
    try {
      started = make();
    } catch {
      opening.current = false;
      now.current.failed(SAMPLE_FAILED);
      return;
    }
    started.client.call("library.info").then(
      () => {
        opening.current = false;
        if (!alive.current) return started.close();
        current.current = started;
        now.current.swapped(true);
        setSession(started);
      },
      () => {
        opening.current = false;
        started.close();
        if (alive.current) now.current.failed(SAMPLE_FAILED);
      },
    );
  }, [make]);
  const leave = useCallback(() => {
    const s = current.current;
    if (!s) return;
    current.current = null;
    s.close();
    now.current.swapped(false);
    setSession(null);
  }, []);
  return { session, offered: !!make, open, leave };
}

/**
 * The person's library's counts while the samples show (Settings' Library line, decision 10):
 * read as they open and again on each change of the real core; null otherwise.
 */
export function useRealCounts(
  real: CoreClient,
  on: boolean,
  countInbox: boolean,
): { itemCount: number | null; inboxCount: number | null } | null {
  const [counts, setCounts] = useState<{ itemCount: number | null; inboxCount: number | null }>({
    itemCount: null,
    inboxCount: null,
  });
  useEffect(() => {
    if (!on) return;
    let live = true;
    let reading = false;
    let again = false;
    const read = async () => {
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      do {
        again = false;
        const [info, inbox] = await Promise.all([
          real.call("library.info").catch(() => null),
          countInbox
            ? real
                .call("items.query", { filter: { scope: "unsorted" }, limit: 1 })
                .catch(() => null)
            : null,
        ]);
        if (!live) return;
        setCounts({ itemCount: info?.itemCount ?? null, inboxCount: inbox?.total ?? null });
      } while (again && live);
      reading = false;
    };
    void read();
    const off = real.subscribe(() => void read());
    return () => {
      live = false;
      off();
    };
  }, [real, on, countInbox]);
  return on ? counts : null;
}
