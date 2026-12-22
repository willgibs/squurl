// Sort's place in the window: opens it over the Inbox, holds its session while it is open, and
// gives the rail, the keys and the page what they need of it. The session and the page are a part
// of their own, fetched after the first frame (shell/parts.ts).
import type { ItemID } from "@squurl/api/types";
import { modalOpen } from "@squurl/ui";
import { ListChecks } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { usePaletteCommands } from "../palette/registry.ts";
import { PREFERENCES, perLibrary, usePreference } from "../preferences.ts";
import { pictureRoom } from "../shell/inspectorPlace.ts";
import { sortPart } from "../shell/parts.ts";
import type { RailSort } from "../shell/Rail.tsx";
import type { InspectorPlacing } from "../shell/useInspectorPlace.ts";
import type { LibraryView } from "../shell/useLibraryView.ts";
import { NO_SEARCH } from "../shell/useSearchConditions.tsx";
import type { Stage } from "../shell/useStage.ts";
import type { SortSession, SortView, SortWindow } from "./session.ts";
import { SORT_LABEL } from "./words.ts";

export interface Sort {
  /** Null while Sort is closed. */
  session: SortSession | null;
  view: SortView | null;
  /** What the rail shows while there is a save to put somewhere. */
  rail: RailSort | null;
  /** The Inspector in Sort: away until Command-I asks for it, for this time only. */
  inspector: InspectorPlacing;
  open(): void;
  /** Leaves Sort, if it is open, for something else that is about to show. */
  leave(): void;
}

const nothing = () => () => {};
const noView = () => null;

export function useSort(
  o: Omit<SortWindow, "library" | "right" | "keep" | "onClosed"> & {
    library: SortWindow["library"] | null;
    stage: Stage;
    libraryId: string | undefined;
    view: LibraryView;
    inspector: InspectorPlacing;
    /** No library is open. */
    closed: boolean;
    /** Puts the focus back in the grid once Sort has gone. */
    focusGrid(): void;
    /** Closes what lies over the library (Rediscover), before Sort opens. */
    makeWay(): void;
  },
): Sort {
  const { library, view, closed } = o;
  const [session, setSession] = useState<SortSession | null>(null);
  const kept = useMemo(() => perLibrary(PREFERENCES.sortLater, o.libraryId ?? ""), [o.libraryId]);
  const [later, setLater] = usePreference(kept);
  const [inspecting, setInspecting] = useState(false);
  const right = pictureRoom(inspecting);
  const now = useRef({ ...o, later, setLater, right });
  now.current = { ...o, later, setLater, right };

  const { go } = view;
  const held = useRef<SortSession | null>(null);
  const open = useCallback(() => {
    if (closed || !library) return;
    void sortPart.load().then(({ SortSession }) => {
      if (held.current) return;
      now.current.makeWay();
      go({ view: "inbox", search: NO_SEARCH });
      let last: readonly ItemID[] = now.current.later;
      const win = (): SortWindow => ({
        ...now.current,
        library,
        keep(ids) {
          if (ids.length === last.length && ids.every((id, i) => id === last[i])) return;
          last = ids;
          now.current.setLater([...ids]);
        },
        onClosed() {
          held.current = null;
          setSession(null);
          setInspecting(false);
          // With a save on the stage the stage gives the focus back as it closes.
          if (!now.current.stage.id) now.current.focusGrid();
        },
      });
      held.current = new SortSession(win, last);
      setSession(held.current);
    });
  }, [closed, library, go]);
  const leave = useCallback(() => session?.leave(), [session]);
  useEffect(() => () => session?.dispose(), [session]);

  // Sort stands over the Inbox: going anywhere else ends it, whatever went there.
  const away = view.mode !== "library" || view.view !== "inbox" || !!view.search.text || closed;
  useEffect(() => {
    if (away) session?.leave();
  }, [away, session]);

  usePaletteCommands([
    {
      id: "inbox.sort",
      label: SORT_LABEL,
      keywords: ["inbox", "file", "organize", "triage"],
      shortcut: ["⇧", "⌘", "I"],
      icon: ListChecks,
      available: () => session === null,
      run: open,
      order: 62,
    },
  ]);
  const onKey = useRef((_: KeyboardEvent) => {});
  onKey.current = (e) => {
    if (e.defaultPrevented || !e.metaKey || !e.shiftKey || e.ctrlKey || e.altKey) return;
    if (e.key.toLowerCase() !== "i" || modalOpen()) return;
    // Taken, so the Go menu's item does not run too.
    e.preventDefault();
    if (!e.repeat) (session ? leave : open)();
  };
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const shown = useSyncExternalStore(session?.subscribe ?? nothing, session?.getSnapshot ?? noView);
  const current = shown?.current ?? null;
  const has = current?.collections;
  const offer = shown?.offer?.id ?? null;
  const sorting = session !== null && !shown?.finished;
  const rail = useMemo<RailSort | null>(
    () =>
      session && sorting
        ? {
            has: has ?? [],
            offer,
            onAdd: (id, stay) => session.add(id, stay),
            onTrash: () => session.trash(),
          }
        : null,
    [session, sorting, has, offer],
  );
  const inspector = useMemo<InspectorPlacing>(
    () => ({
      ...o.inspector,
      shown: inspecting,
      toggle: () => setInspecting((on) => !on),
      room: () => right,
    }),
    [o.inspector, inspecting, right],
  );
  return { session, view: shown, rail, inspector, open, leave };
}
