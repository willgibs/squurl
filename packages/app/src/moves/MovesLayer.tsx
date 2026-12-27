// Bringing in folders, over the window: the panel and the line, and who they belong to; and the page of a
// collection file, which is looked around in before it is added. A part of
// its own (shell/parts.ts), here just after the first screen, since a move that was cut short speaks
// up by itself.
import type { Collection, CollectionID, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { modalOpen } from "@squurl/ui";
import {
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { displayName, fullName } from "../collections/names.ts";
import type { HostServices } from "../host.ts";
import { usePart } from "../lazy.ts";
import { useEvent } from "../shell/hooks.ts";
import { openedPart } from "../shell/parts.ts";
import type { Given } from "../shell/useIntake.tsx";
import type { UndoLog } from "../shell/useUndoLog.ts";
import type { CardSize } from "../shell/views.ts";
import { FootLine, same } from "./FootLine.tsx";
import { MovePanel } from "./MovePanel.tsx";
import { useBrought } from "./names.ts";
import { MovesStore, type OpenedFile } from "./store.ts";
import {
  type InTheWay,
  type Into,
  type LineAct,
  lineWords,
  NAMES_TITLE,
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
  /** It is taken, and is let go of here (`Given.taken`). */
  onGiven(): void;
  collections: readonly Collection[];
  /** Pictures whose colors are not read yet, null until known. */
  pending: number | null;
  undo: UndoLog;
  announce(text: string): void;
  notice(title: string): void;
  /** Something lies over the page that the line stands on. */
  covered: boolean;
  /** What is in a collection file, to look around in (`HostServices.opened`). */
  opened: HostServices["opened"];
  /** The card size there, as in the library. */
  size: CardSize;
  /** The page of a file stands over the window, or no longer does. */
  onFile(open: boolean): void;
  /** Looks for a newer Squurl; absent where this copy does not check for updates. */
  onUpdate?: (() => void) | undefined;
  /** What was in the file is in the library, in this collection. */
  onAdded(collection: CollectionID): void;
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
  const { client, given, pending, undo, announce, notice } = p;
  const nameOf = useEvent(p.nameOf);
  const onAdded = useEvent(p.onAdded);
  const onGiven = useEvent(p.onGiven);
  const { remember } = useBrought(p.ownId);
  const [store] = useState(
    (): MovesStore =>
      new MovesStore(client, {
        onEnded: (move) =>
          undo.record({ kind: "batch", id: move.batchId }, undefined, store.undoing(move)),
        nameOf,
        onHeard: remember,
        onAdded,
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
    onGiven();
    void store.look(given);
  }, [store, given, onGiven]);
  useEffect(() => store.setPending(pending), [store, pending]);

  // ---------------------------------------------------------------- a file's page

  const file = snap.opened;
  const isOpen = file !== null;
  const OpenedPage = usePart(openedPart, isOpen);
  // It shows what it showed while it goes.
  const [page, setPage] = useState<{ file: OpenedFile; over: boolean } | null>(null);
  if (file && page?.file !== file)
    setPage({ file, over: page !== null && (page.over || page.file.move.id !== file.move.id) });
  const fileId = page?.file.move.id;
  const { opened: openedOf, onFile } = p;
  const inFile = useMemo(() => (fileId && openedOf ? openedOf(fileId) : null), [fileId, openedOf]);
  useEffect(() => {
    // Let go before its page was here: there is nothing to see out.
    if (!isOpen && !OpenedPage) setPage(null);
  }, [isOpen, OpenedPage]);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current === isOpen) return;
    wasOpen.current = isOpen;
    onFile(isOpen);
  }, [onFile, isOpen]);
  const covered = p.covered || isOpen;
  // As the library has it now: renamed it goes by its new name, and deleted it is no place to go to.
  const joins = p.collections.find((c) => c.id === page?.file.joins);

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
  // The one that comes back for the colors alone has nothing to say of what goes on.
  const tells = line !== null && line.is !== "colors";
  const { onTelling } = p;
  useEffect(() => onTelling(tells), [onTelling, tells]);
  const passed = useCallback(() => store.passed(), [store]);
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
      {page && inFile && OpenedPage ? (
        <OpenedPage
          key={page.file.move.id}
          file={page.file}
          collection={inFile}
          size={p.size}
          joins={joins && { id: joins.id, name: fullName(joins) }}
          over={page.over}
          leaving={!isOpen}
          onLeft={() => setPage(null)}
          undo={undo}
          announce={announce}
          onAdd={(to) => void store.add(to)}
          onShow={(id) => {
            store.leaveFile();
            onAdded(id);
          }}
          onDontAsk={() => store.dontAsk()}
          onLeave={() => store.leaveFile()}
        />
      ) : null}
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
          onUpdate={
            p.onUpdate &&
            (() => {
              store.dismiss();
              p.onUpdate?.();
            })
          }
          onClose={() => store.dismiss()}
          onClosed={() => setShown(null)}
        />
      ) : null}
      <FootLine
        label="Bringing in folders"
        titles={NAMES_TITLE}
        words={say}
        state={state}
        heard={`${line?.move.id} ${line?.is}`}
        covered={covered}
        announce={announce}
        onPassed={passed}
        onAct={onAct}
        files={files}
        onOpenItem={p.onOpenItem}
      />
    </>
  );
}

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
