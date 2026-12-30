// What the pages of Settings share: what the frame around them (../Settings.tsx) hands each one, and
// how a page reads its own store. A page lives while it shows; what has to outlast it (a refusal, a
// search in Tags, a shortcut being pressed) is the frame's.
import type { CoreClient } from "@squurl/core-client";
import { type AgentsNotice, cleanUntrustedText, modalOpen } from "@squurl/ui";
import {
  type ReactElement,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { HostServices } from "../../host.ts";
import { focusIsFree } from "../focus.ts";
import { errorText } from "../messages.ts";
import type { Undoable } from "../useUndoLog.ts";

export interface PaneProps {
  client: CoreClient;
  host: HostServices;
  /** Settings is open; false while it fades. */
  open: boolean;
  /** The page's title, where focus starts. */
  heading: RefObject<HTMLHeadingElement | null>;
  told: Told;
  /** Clock and time zone; stories pin both. */
  now: number | undefined;
  timeZone: string | undefined;
}

/**
 * The person changed something here (an undo made in the activity feed, a tag renamed or deleted),
 * by what takes it back. The shell puts it on its undo log, so Cmd+Z takes it back like any other
 * change; with `said` it also shows a toast, whose Undo is that same entry. `onUndone` runs once the
 * change has been undone, whichever of the two did it.
 */
export type OnChanged = (
  undoable: Undoable,
  said?: { title: string; onUndone: () => void },
) => void;

/**
 * What the person is told on the page itself. A refusal stays until dismissed: a toast that fades
 * could be missed, and the state it leaves (agents still on, an app still paired) matters.
 */
export interface Told {
  notices: AgentsNotice[];
  dismiss(id: string): void;
  clear(): void;
  /** A sentence whose names are already cleaned and isolated. */
  say(text: string): void;
  /** The core's own sentence, as it is. */
  refused(error: unknown): void;
  /** "Could not turn on agents.", and why. */
  failed(what: string): (error: unknown) => void;
}

/** What went wrong, as text that cannot disturb the page. */
export const why = (error: unknown): string => cleanUntrustedText(errorText(error), 200);

export function useTold(): Told {
  const [notices, setNotices] = useState<AgentsNotice[]>([]);
  const last = useRef(0);
  // The same for as long as Settings lives: its controls, which the host holds, are made of them.
  const ways = useMemo(() => {
    const say = (text: string) =>
      setNotices((list) => [...list, { id: String(last.current++), text }]);
    return {
      dismiss: (id: string) => setNotices((list) => list.filter((n) => n.id !== id)),
      clear: () => setNotices([]),
      say,
      refused: (error: unknown) => say(why(error)),
      failed: (what: string) => (error: unknown) => say(`Could not ${what}. ${why(error)}`.trim()),
    };
  }, []);
  return { notices, ...ways };
}

/**
 * For every page to call. A control that goes away (Turn on agents, once agents are on; a row once
 * revoked) drops focus to the page's body: it comes back to the title, never to a control that
 * grants access.
 *
 * Not as the page appears: the dialog or the frame puts focus on its title then. Were it there
 * already, the dialog would leave it alone, and a popover closing behind Settings would take it.
 */
export function useKeptFocus({ open, heading }: Pick<PaneProps, "open" | "heading">): void {
  const isShown = useRef(false);
  useEffect(() => {
    if (isShown.current && open && focusIsFree() && !modalOpen("consent")) heading.current?.focus();
    isShown.current = true;
  });
}

/** On a page that still waits for its first answer; pictures and tests wait until it is gone. */
export const Waiting = ({ until }: { until: boolean }): ReactElement | null =>
  until ? null : <span data-settling="" hidden />;

interface PageStore {
  start(): Promise<unknown>;
  dispose(): void;
  readonly subscribe: (listener: () => void) => () => void;
  getSnapshot(): unknown;
}

const noop = () => () => {};

/** A store of the page's own, for as long as the page shows. */
export function usePageStore<S extends PageStore>(
  Store: new (client: CoreClient) => S,
  client: CoreClient,
): { store: S | null; snap: ReturnType<S["getSnapshot"]> | null } {
  const [store, setStore] = useState<S | null>(null);
  useEffect(() => {
    const own = new Store(client);
    setStore(own);
    void own.start();
    return () => {
      own.dispose();
      setStore(null);
    };
  }, [Store, client]);
  const read = () => (store?.getSnapshot() ?? null) as ReturnType<S["getSnapshot"]> | null;
  return { store, snap: useSyncExternalStore(store ? store.subscribe : noop, read, read) };
}
