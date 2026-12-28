// What comes to an open board from outside the window: from Finder or a browser, dropped or pasted.
// It is saved to the library first and is on the board then; until it is, a place is kept for it.

import type { BoardItem, ItemID, NodeID } from "@squurl/api/types";
import type { BoardView, Carried } from "@squurl/canvas";
import type { CoreClient } from "@squurl/core-client";
import { type ActionResult, changeState } from "@squurl/data";
import { type RefObject, useImperativeHandle, useState } from "react";
import { failureMessage } from "../shell/addedWords.ts";
import { useEvent } from "../shell/hooks.ts";
import { ADDRESS_REFUSED, plural, refusalText } from "../shell/messages.ts";
import type { BoardIntake, BoardPoint, Saved } from "../shell/useIntake.tsx";
import type { Toast } from "../shell/useUndoLog.ts";
import { measured } from "./measured.ts";
import { savedOnBoard, tooManyFor } from "./openWords.ts";
import { type BoardSession, boardItemOf } from "./session.ts";
import { shapesOf, UNKNOWN } from "./shapes.ts";

type Taking = Parameters<BoardIntake["take"]>[0];

export function useBoardIntake(o: {
  /** What the window's intake calls. Null while nothing can be put on the board. */
  intake: RefObject<BoardIntake | null>;
  on: boolean;
  view: BoardView | null;
  session: BoardSession;
  client: CoreClient;
  /** How many more things the board can hold. */
  room: number;
  toast: Toast;
  /** Something is over the board, or no more. */
  onCarrying(on: boolean): void;
  /** Things came onto the board at a point of the window, or in the middle. */
  onLanded(nodes: readonly NodeID[], at: BoardPoint | null): void;
}): { keeping: number } {
  const { view, session, client, toast } = o;
  // Places kept now: the board counts them as it would the things themselves.
  const [keeping, setKeeping] = useState(0);
  const room = () => o.room - keeping;

  const over = useEvent((count: number, at: BoardPoint) => {
    if (!view) return;
    o.onCarrying(true);
    view.carry(places(count), at);
  });
  const out = useEvent(() => {
    view?.cancelCarry();
    o.onCarrying(false);
  });

  const take = useEvent(async ({ files, count, at, save }: Taking): Promise<void> => {
    if (!view) return;
    const free = room();
    const refuse = () => toast(tooManyFor(free));
    if (count > free) {
      out();
      refuse();
      return;
    }
    let refused = false;
    // Asked at once: the Mac holds what a drop carried only for a moment.
    const saving = save((n) => {
      refused = n > free;
      return !refused;
    });
    setKeeping((n) => n + count);
    try {
      const shapes = files.length === count ? await shapesOf(files) : places(count);
      // Let go only now, so that the engine finds the place for the shape it really has.
      if (at) view.carry(shapes, at);
      const kept = view.keep(shapes, at ? view.dropCarried() : null);
      o.onCarrying(false);
      try {
        const saved = await saving;
        if (refused) refuse();
        if (!saved) return;
        await restoreAndSay(saved);
        const ids = [...(saved.files?.ids ?? []), ...(saved.links?.ids ?? [])];
        const came = ids.filter((id) => id !== null);
        await session.records.want(came);
        await measured(client, session.records, came);
        const nodes = kept.fill(ids.map((id) => (id ? itemOf(session, id) : null)));
        if (nodes.length > 0) o.onLanded(nodes, at);
      } finally {
        kept.leave();
      }
    } finally {
      setKeeping((n) => n - count);
    }
  });

  /**
   * What was in the Trash already is taken out of it. Then the one thing is said that nobody can
   * see on the board. Undo there takes things off the board and never touches what was saved.
   */
  const restoreAndSay = async ({ files, links }: Saved): Promise<void> => {
    const both = [...(files?.duplicates ?? []), ...(links?.duplicates ?? [])];
    const trashed = both.filter((d) => d.trashed).map((d) => d.id);
    const failures: string[] = [];
    if (files && files.failed.length > 0) failures.push(failureMessage(files.failed));
    if (links && links.failed.length > 0) failures.push(ADDRESS_REFUSED);
    let restored: ActionResult = { changed: 0, activityIds: [] };
    if (trashed.length > 0) {
      try {
        restored = await changeState(client, "restore", trashed);
      } catch (e) {
        failures.push(`Could not restore ${plural(trashed.length, "item")}: ${refusalText(e)}`);
      }
    }
    const into = (files?.into ?? links?.into)?.name;
    const filed = into === undefined ? 0 : (files?.filed ?? 0) + (links?.filed ?? 0);
    const saved = (files?.added.length ?? 0) + (links?.added.length ?? 0) + filed;
    const said = savedOnBoard({ saved: saved > 0, into, restored: restored.changed, failures });
    // Its Undo would speak for all that the message says, so it is there for a restore alone.
    const undoable = saved === 0 && failures.length === 0 ? restored.activityIds : [];
    if (said) toast(said.title, undoable, { description: said.description });
  };

  useImperativeHandle<BoardIntake | null, BoardIntake | null>(
    o.intake,
    () => (o.on && view ? { over, out, take, write: (text) => view.write(text) } : null),
    [o.on, view, over, out, take],
  );
  return { keeping };
}

const lists = new Map<number, readonly Carried[]>();
/** So many things of an unknown shape: the same list each time, by which the engine knows them. */
function places(count: number): readonly Carried[] {
  let list = lists.get(count);
  if (!list) {
    lists.clear();
    list = Array.from({ length: count }, () => UNKNOWN);
    lists.set(count, list);
  }
  return list;
}

/** One whose record cannot be read has a place all the same, and its picture once it can. */
const itemOf = (session: BoardSession, id: ItemID): BoardItem => {
  const rec = session.records.get(id);
  return rec ? boardItemOf(rec) : { id, kind: "image", ...UNKNOWN };
};
