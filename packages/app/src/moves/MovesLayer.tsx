// Bringing in folders, over the window: the panel and the line, and who they belong to. A part of
// its own (shell/parts.ts), here just after the first screen, since a move that was cut short speaks
// up by itself.
import type { Collection, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { modalOpen } from "@squurl/ui";
import {
  type ReactElement,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { displayName } from "../collections/names.ts";
import { useEvent } from "../shell/hooks.ts";
import type { Given } from "../shell/useIntake.tsx";
import type { UndoLog } from "../shell/useUndoLog.ts";
import { MoveLine } from "./MoveLine.tsx";
import { MovePanel } from "./MovePanel.tsx";
import { useBrought } from "./names.ts";
import { MovesStore, PASS_MS } from "./store.ts";
import {
  type InTheWay,
  type Into,
  type LineAct,
  lineWords,
  type PanelWords,
  panelWords,
} from "./words.ts";

export interface MovesLayerProps {
  /** The person's own library. */
  client: CoreClient;
  /** Its id, while it shows. */
  ownId: string | undefined;
  /** Folders just given, taken once; another object each time. */
  given: Given | null;
  collections: readonly Collection[];
  /** Pictures whose colors are not read yet, null until known. */
  pending: number | null;
  undo: UndoLog;
  announce(text: string): void;
  notice(title: string): void;
  /** Something lies over the page that the line stands on. */
  covered: boolean;
  /** Asks for a folder; absent where there is no picker. */
  onChoose?: (() => void) | undefined;
  /** The line tells of a move, and of the reading of its colors, or no longer does. */
  onTelling(tells: boolean): void;
  onByColor(): void;
  onOpenItem(id: ItemID): void;
  /** What stands in the way of an undo: its name, and the window going there. */
  nameOf(what: Omit<InTheWay, "name">): Promise<string>;
  onShow(what: InTheWay): void;
}

export function MovesLayer(p: MovesLayerProps): ReactElement {
  const { client, given, pending, undo, announce, notice, covered } = p;
  const nameOf = useEvent(p.nameOf);
  const { remember } = useBrought(p.ownId);
  const [store] = useState(
    (): MovesStore =>
      new MovesStore(client, {
        onEnded: (move) =>
          undo.record({ kind: "batch", id: move.batchId }, undefined, store.undoing(move)),
        nameOf,
        onHeard: remember,
        onFailed: notice,
        after: (ms, run) => {
          const timer = setTimeout(run, ms);
          return () => clearTimeout(timer);
        },
      }),
  );
  const snap = useSyncExternalStore(store.subscribe, store.get);
  useEffect(() => store.follow(), [store]);
  const taken = useRef<Given | null>(null);
  useEffect(() => {
    if (!given || taken.current === given) return;
    taken.current = given;
    void store.look(given);
  }, [store, given]);
  useEffect(() => store.setPending(pending), [store, pending]);

  // ---------------------------------------------------------------- the panel

  const into = (id: string | undefined): Into | undefined => {
    const c = id === undefined ? undefined : p.collections.find((one) => one.id === id);
    return c && { name: displayName(c), nested: c.parentId !== undefined };
  };
  const { panel } = snap;
  const words: PanelWords | null = !panel
    ? null
    : "refused" in panel
      ? panel.refused
      : panelWords(panel.move, into(panel.move.into), snap.running ?? undefined);
  // It says what it said while it goes, and waits while another question is open.
  const [shown, setShown] = useState<PanelWords | null>(null);
  const free = useModalFree(words !== null && shown === null);
  if (words && (shown !== null || free) && !same(words, shown)) setShown(words);

  // ----------------------------------------------------------------- the line

  const { line, colors } = snap;
  const say = line ? lineWords(line, colors) : null;
  const state = line ? `${line.move.id} ${line.is} ${colors === "ready" ? "ready" : ""}` : "";
  // What it said stays in it as it leaves.
  const [last, setLast] = useState<{ words: NonNullable<typeof say>; state: string } | null>(null);
  if (say && (last?.state !== state || !same(last.words, say))) setLast({ words: say, state });
  useEffect(() => {
    if (line || !last) return;
    const timer = setTimeout(() => setLast(null), 240);
    return () => clearTimeout(timer);
  }, [line, last]);
  // The one that comes back for the colors alone has nothing to say of what goes on.
  const tells = line !== null && line.is !== "colors";
  const { onTelling } = p;
  useEffect(() => onTelling(tells), [onTelling, tells]);
  const said = say?.said ?? "";
  const heard = `${line?.move.id} ${line?.is}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each state, not for its numbers.
  useEffect(() => {
    if (said) announce(said);
  }, [heard, announce]);

  // It passes only while someone could read it.
  const [held, setHeld] = useState(false);
  const passing = say?.passing === true && !held && !covered;
  useEffect(() => {
    if (!passing || !state) return;
    let timer = 0;
    const run = () => {
      clearTimeout(timer);
      if (document.visibilityState === "visible")
        timer = window.setTimeout(() => store.passed(), PASS_MS);
    };
    run();
    document.addEventListener("visibilitychange", run);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [passing, state, store]);

  const onAct = useEvent((act: LineAct) => {
    if (!line) return;
    const { id, batchId } = line.move;
    if (act === "goOn" && line.is !== "partly_back") store.goOn(id);
    else if (act === "undo" || act === "goOn")
      undo.takeBack({ kind: "batch", id: batchId }, store.undoing(line.move));
    else if (act === "show") {
      if (line.is === "stays" && line.because) p.onShow(line.because);
    } else store.stop(id);
    if (act === "byColor") p.onByColor();
  });
  const moveId = line?.move.id;
  const files = useCallback(
    (group: "there" | "failed") =>
      moveId
        ? client.call("moves.files", { id: moveId, group })
        : Promise.reject(new Error("gone")),
    [client, moveId],
  );

  return (
    <>
      {shown ? (
        <MovePanel
          words={shown}
          open={words !== null}
          onBringIn={(answer) => store.bringIn(answer)}
          onAnother={
            p.onChoose &&
            (() => {
              store.dismiss();
              p.onChoose?.();
            })
          }
          onClose={() => store.dismiss()}
          onClosed={() => setShown(null)}
        />
      ) : null}
      {last ? (
        <MoveLine
          words={last.words}
          state={last.state}
          open={line !== null}
          covered={covered}
          onAct={onAct}
          files={files}
          onOpenItem={p.onOpenItem}
          onHeld={setHeld}
        />
      ) : null}
    </>
  );
}

const same = (a: object, b: object | null): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Whether no other modal is open, looked at again until so while `wanted`. */
function useModalFree(wanted: boolean): boolean {
  const [free, setFree] = useState(() => !modalOpen());
  useEffect(() => {
    if (!wanted) return;
    const look = () => setFree(!modalOpen());
    look();
    const timer = setInterval(look, 200);
    return () => clearInterval(timer);
  }, [wanted]);
  return free;
}
