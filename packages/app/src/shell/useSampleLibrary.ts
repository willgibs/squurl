// The sample library opened at run time: the window's library client swaps to a fresh in-window
// sample core and back, while the person's own library stays open underneath. The host makes the core (`HostServices.sampleLibrary`); this file only
// holds it, so nothing here imports a transport.
import type { CoreClient } from "@squurl/core-client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { HostServices, SampleSession } from "../host.ts";
import { SAMPLE_FAILED } from "./firstLaunch.ts";

/**
 * The samples' host: their pictures, and nothing that reaches a file (their saves have none): no
 * Quick Look, no drag out, no picture of a board, no collection as a file, no Finder and no file rows in the card's menu. Nor
 * is a page visited: their core has no way out.
 */
export function samplesHost(host: HostServices, session: SampleSession): HostServices {
  const {
    quickLook: _quickLook,
    closeQuickLook: _closeQuickLook,
    dragOut: _dragOut,
    boardPicture: _boardPicture,
    lifted: _lifted,
    boardPDF: _boardPDF,
    boardMovie: _boardMovie,
    collectionFile: _collectionFile,
    pageUrl: _pageUrl,
    liftedUrl: _liftedUrl,
    smallPictures: _smallPictures,
    reveal: _reveal,
    revealItems: _revealItems,
    copyPicture: _copyPicture,
    keepInSight: _keepInSight,
    openFile: _openFile,
    defaultApp: _defaultApp,
    isTooLarge: _isTooLarge,
    share: _share,
    visitsPages: _visitsPages,
    ...rest
  } = host;
  const { mediaUrl, liftedUrl } = session;
  return { ...rest, mediaUrl, ...(liftedUrl && { liftedUrl }) };
}

export interface SampleRun {
  /** The open samples; null while the person's own library shows. */
  session: SampleSession | null;
  /** Whether they show, as of the call: for what goes on across a swap. */
  isOpen(): boolean;
  /** The samples can open here (the Mac app with the real core). */
  offered: boolean;
  open(): void;
  leave(): void;
  /**
   * Starts a core before anyone asks for it, so its first pictures can stand on the start and `open`
   * shows them at once; the same one until it is opened or let go. Null where none starts: `open`
   * then tries again, and says so when it fails.
   */
  prepare(): Promise<SampleSession | null>;
  /** Ends a prepared core nobody opened. */
  letGo(): void;
  /**
   * Calls `listener` in the same update as each swap (true as the samples show, false as they
   * go), so what belongs to one library starts again with the client; returns the unsubscribe.
   */
  onSwap(listener: (open: boolean) => void): () => void;
}

interface Prepared {
  /** Null while the host makes it. */
  session: SampleSession | null;
  /** The session once its core has answered. */
  answered: Promise<SampleSession>;
  /** Let go: it is closed as soon as it is there. */
  over: boolean;
}
const end = (one: Prepared | null) => {
  if (!one) return;
  one.over = true;
  one.session?.close();
};

/**
 * Opens and leaves the samples. They show once their core answers; one that does not start
 * leaves the window on the person's library and says so.
 */
export function useSampleLibrary(host: HostServices, failed: (title: string) => void): SampleRun {
  const make = host.sampleLibrary;
  const [session, setSession] = useState<SampleSession | null>(null);
  const current = useRef<SampleSession | null>(null);
  /** Started ahead: its core has answered, or is about to. */
  const prepared = useRef<Prepared | null>(null);
  const opening = useRef(false);
  const alive = useRef(true);
  const listeners = useRef(new Set<(open: boolean) => void>());
  const onSwap = useCallback((listener: (open: boolean) => void) => {
    const all = listeners.current;
    all.add(listener);
    return () => all.delete(listener);
  }, []);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      current.current?.close();
      current.current = null;
      end(prepared.current);
      prepared.current = null;
    };
  }, []);
  /** The prepared core, or one started now. */
  const start = useCallback(() => {
    if (prepared.current || !make) return prepared.current;
    const answer = async () => {
      const session = await make();
      mine.session = session;
      if (mine.over) session.close();
      await session.client.call("library.info");
      return session;
    };
    const mine: Prepared = { session: null, over: false, answered: Promise.resolve().then(answer) };
    prepared.current = mine;
    return mine;
  }, [make]);
  const letGo = useCallback(() => {
    // One being opened is no longer only prepared.
    if (opening.current) return;
    end(prepared.current);
    prepared.current = null;
  }, []);
  const prepare = useCallback(async () => {
    const mine = start();
    try {
      return (await mine?.answered) ?? null;
    } catch {
      if (prepared.current === mine) letGo();
      return null;
    }
  }, [start, letGo]);
  const open = useCallback(() => {
    if (!make || current.current || opening.current) return;
    opening.current = true;
    const started = start();
    started?.answered.then(
      (session) => {
        opening.current = false;
        // Let go meanwhile, or the window has closed.
        if (!alive.current || prepared.current !== started) return end(started);
        prepared.current = null;
        current.current = session;
        for (const swapped of listeners.current) swapped(true);
        setSession(session);
      },
      () => {
        opening.current = false;
        letGo();
        if (alive.current) failed(SAMPLE_FAILED);
      },
    );
  }, [make, failed, start, letGo]);
  const leave = useCallback(() => {
    const s = current.current;
    if (!s) return;
    current.current = null;
    s.close();
    for (const swapped of listeners.current) swapped(false);
    setSession(null);
  }, []);
  const isOpen = useCallback(() => current.current !== null, []);
  return { session, isOpen, offered: !!make, open, leave, prepare, letGo, onSwap };
}

/**
 * The person's library's counts while the samples show (for Settings' Library line):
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
