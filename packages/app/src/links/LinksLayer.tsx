// Get Picture, over the window: the visits a person asked for, and the line at the window's foot that
// tells of those asked for on the cards. A link that is open says for itself how its own goes. A part
// of its own (shell/parts.ts), since most days nobody asks.

import type { ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import {
  type ReactElement,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { onLeaving } from "../leaving.ts";
import { FootLine } from "../moves/FootLine.tsx";
import type { NamedFiles } from "../moves/MoveLine.tsx";
import type { LineAct } from "../moves/words.ts";
import { useEvent } from "../shell/hooks.ts";
import { itemLabel } from "../shell/labels.ts";
import { AT_ONCE } from "../shell/messages.ts";
import type { UndoLog } from "../shell/useUndoLog.ts";
import type { Press, VisitsBoard } from "./board.ts";
import { LinkRuns, named, type Run } from "./runs.ts";
import { gotWords, LIST_TITLE, runWords, type Tally } from "./words.ts";

export interface LinksLayerProps {
  /** The person's own library. */
  client: CoreClient;
  /** Every press since the window opened, the last one last. */
  presses: readonly Press[];
  board: VisitsBoard;
  undo: UndoLog;
  announce(text: string): void;
  /** Something lies over the page that the line stands on. */
  covered: boolean;
  /** Another line has the window's foot. */
  over: boolean;
  onOpenItem(id: ItemID): void;
  /** Hands over what stops the visit of the link that is open. */
  onStop(stop: (id: ItemID) => void): void;
}

export function LinksLayer(p: LinksLayerProps): ReactElement {
  const { client, presses, board, undo, announce } = p;
  const onEnded = useEvent((run: Run, { pictures, titles, why }: Tally) => {
    if (run.on === "page" && why) announce(why);
    if (pictures + titles === 0) return;
    const batch = { kind: "batch", id: run.batch } as const;
    if (run.on === "cards") undo.record(batch, () => runs.undone(run));
    else {
      const got = pictures > 0 ? gotWords(titles > 0) : "Got a title.";
      undo.toast(got.replace(/\.$/, ""), batch, { on: client });
    }
  });
  const [runs] = useState((): LinkRuns => new LinkRuns(client, board, { onEnded }));
  const { onStop } = p;
  useEffect(() => onStop((id) => runs.stopOne(id)), [onStop, runs]);
  // Squurl does not wait for pages as it quits, and visits no more of them.
  useEffect(() => onLeaving("items.fetchPicture", () => runs.stopAll()), [runs]);
  const taken = useRef(0);
  useEffect(() => {
    for (const press of presses.slice(taken.current)) {
      if (press.on === "page") announce("Visiting its page");
      runs.press(press);
    }
    taken.current = presses.length;
  }, [runs, presses, announce]);

  const told = useSyncExternalStore(runs.subscribe, runs.get);
  const run = told?.run;
  const words = told ? runWords(told.tally) : null;
  const state = run ? `${run.batch} ${told?.tally.going ? "going" : "ended"}` : "";
  const onAct = useEvent((act: LineAct) => {
    if (!run) return;
    if (act === "stop") runs.stop(run);
    else if (act === "close") runs.dismiss();
    else if (act === "undo") {
      // The log says what comes of it, as for Cmd+Z.
      runs.undone(run);
      undo.takeBack(
        { kind: "batch", id: run.batch },
        { onSent() {}, onDone: () => announce("Undone"), onRefused() {}, again: () => true },
      );
    }
  });
  const files = useCallback(
    async (group: "there" | "failed"): Promise<NamedFiles> => {
      const pages = run ? named(run, group) : [];
      // As they are called now: a page that offers no picture can have brought its title.
      const { items } = await client
        .call("items.get", { ids: pages.slice(0, AT_ONCE).map(({ id }) => id) })
        .catch(() => ({ items: [] }));
      const now = new Map(items.map((item) => [item.id, itemLabel(item)]));
      return {
        files: pages.map(({ id, name, beside }) => ({
          name: now.get(id) ?? name,
          folder: beside,
          itemId: id,
        })),
        truncated: false,
      };
    },
    [client, run],
  );
  const passed = useCallback(() => runs.dismiss(), [runs]);
  return (
    <FootLine
      label="Getting pictures"
      titles={LIST_TITLE}
      words={words}
      state={state}
      heard={state}
      covered={p.covered}
      over={p.over}
      announce={announce}
      onPassed={passed}
      onAct={onAct}
      files={files}
      onOpenItem={p.onOpenItem}
    />
  );
}
