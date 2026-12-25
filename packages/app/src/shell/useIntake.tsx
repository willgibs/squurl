// Saves that come in by hand: a drop from outside the window, a paste, Add, and files opened with
// the app. Whatever the way, `add` sends them to the person's own library and says so once.
import type { Collection, CollectionID, ItemID } from "@squurl/api/types";
import { type CoreClient, newBatchId } from "@squurl/core-client";
import {
  type AddReport,
  addFiles,
  addLinks,
  addPaths,
  type IngestFile,
  type IngestLink,
  MEDIA_TYPES,
  type MissingFiles,
} from "@squurl/data";
import { modalOpen, type ToastAlso, usePart } from "@squurl/ui";
import {
  type ReactElement,
  type RefObject,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import type { HostFiles, HostIntake } from "../host.ts";
import {
  addedToasts,
  carriesSaves,
  type DropInto,
  draggedFiles,
  droppedLinks,
  dropTarget,
  dropWords,
  pastedAddress,
  placeDropLabel,
  withMissing,
} from "./dropIn.ts";
import { START_DROP } from "./firstLaunch.ts";
import { isTextField } from "./keys.ts";
import { errorText } from "./messages.ts";
import type { NewerFiles } from "./newerWords.ts";
import { takeOpenedFiles } from "./opened.ts";
import { smallPart } from "./parts.ts";
import type { Revealer } from "./useReveal.ts";
import type { Toast, Toasts } from "./useUndoLog.ts";

/** What comes in: files the page read, or the host's own answer, and addresses the page read. */
export interface Incoming {
  files?: readonly IngestFile[];
  /** Asks the host, which names files by path; with none, the event's `files` are read. */
  native?: (() => Promise<HostFiles>) | undefined;
  /** The collection a drop went to. */
  into?: DropInto | null;
  /** Used when the host gave nothing. */
  links?: readonly IngestLink[];
}

/** Folders a person gave, with what came beside them, for the part that brings them in (../moves). */
export interface Given {
  readonly paths: readonly string[];
  readonly into?: CollectionID | undefined;
}

/** What was saved of it: files, else addresses. */
export interface Saved {
  files: AddReport | null;
  links: AddReport | null;
}

/**
 * What an open board takes from outside the window (boards/intake.ts). It keeps the places; the
 * saving is the window's, so a file comes into the library the same way wherever it is dropped.
 */
export interface BoardIntake {
  /** A drag is over the window: each thing shows as a place under the pointer. */
  over(count: number, at: BoardPoint): void;
  /** It has left the window. */
  out(): void;
  /**
   * Saves what came and puts it on the board, where it was dropped or, pasted, in the middle.
   * `save` asks `fits` how many there may be before it saves any.
   */
  take(o: {
    files: readonly IngestFile[];
    count: number;
    at: BoardPoint | null;
    save(fits: (count: number) => boolean): Promise<Saved | null>;
  }): Promise<void>;
  /** Puts pasted words on the board. */
  write(text: string): void;
}

export interface BoardPoint {
  clientX: number;
  clientY: number;
  metaKey: boolean;
}

/** A drag from outside, over the window. */
interface Dragging {
  into: DropInto | null;
  /** The words by the pointer, over a collection that lights. */
  label: string | null;
  over: boolean;
}

export interface Intake {
  /** Add: the host's picker, or the browser's. */
  choose(): void;
  /** Bring In a Folder…; absent where the host names no folders. */
  chooseFolders: (() => void) | undefined;
  dragging: Dragging | null;
  /** For IntakeLayer. */
  label: RefObject<HTMLDivElement | null>;
  point: RefObject<{ x: number; y: number }>;
  input: RefObject<HTMLInputElement | null>;
  addChosen(files: readonly IngestFile[]): void;
  /** Collections saved as a file that came in and that this Squurl does not open, until said. */
  newer: NewerFiles | null;
  newerSaid(): void;
}

export function useIntake(o: {
  /** The person's own library: every add goes there, also while the samples show. */
  real: CoreClient;
  host: HostIntake | undefined;
  /** Whether the samples show, as of the call. */
  samplesOpen(): boolean;
  files: MissingFiles | null;
  collections: readonly Collection[];
  /** The collection the grid shows, where a drop on the grid goes. */
  open: DropInto | null;
  /** No library is open, or a drag of our own is on its way back: nothing is taken. */
  closed: boolean;
  /**
   * The board that is open takes what comes, or null with none open. While the samples show, a
   * board is not the person's, and what comes goes to their own library as from any other page.
   */
  board: RefObject<BoardIntake | null> | null;
  ownDrag(): boolean;
  toast: Toast;
  toasts: Toasts;
  /** For Show, on the toast of an add made while the samples show. */
  showOwn: Revealer["showOwn"];
  /** Takes what came with a folder in it: it is counted, and then asked about. */
  bringIn(given: Given): void;
  /** Get Picture for links that came in alone; undefined where nothing visits a page. */
  pictures(links: readonly ItemID[]): ToastAlso | undefined;
}): Intake {
  const { real, host, samplesOpen, files, toast, toasts, showOwn, bringIn, pictures } = o;
  const [dragging, setDragging] = useState<Dragging | null>(null);
  // Where the pointer is, and the words that follow it: moved straight on the element, never by a
  // render.
  const point = useRef({ x: 0, y: 0 });
  const label = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const [newer, setNewer] = useState<NewerFiles | null>(null);
  const newerSaid = useCallback(() => setNewer(null), []);

  /** Saves what came in. Null when nothing was: it was refused by `fits`, or failed and was said. */
  const save = useCallback(
    async (
      { files: dropped = [], native, links: pageLinks = [] }: Incoming,
      collectionId?: CollectionID,
      fits: (count: number) => boolean = () => true,
    ): Promise<Saved | null> => {
      let fromFiles: AddReport | null = null;
      let fromLinks: AddReport | null = null;
      const before = files?.mark() ?? 0;
      try {
        const named = native ? await native() : null;
        if (named?.folders?.length) {
          // On a board as well: a folder goes into the library, with what came beside it.
          bringIn({ paths: named.paths, ...(collectionId ? { into: collectionId } : {}) });
          named.done?.();
          return null;
        }
        const links = named?.links ?? (named ? [] : pageLinks);
        const count = named ? named.paths.length || links.length : dropped.length || links.length;
        if (!fits(count)) {
          named?.done?.();
          return null;
        }
        const batchId = newBatchId();
        if (named && named.paths.length > 0) {
          try {
            const { paths, source, collections, unsupported } = named;
            const options = { collectionId, source, batchId, collections, unsupported };
            fromFiles = await addPaths(real, paths, options);
          } finally {
            named.done?.();
          }
        } else if (dropped.length > 0) {
          fromFiles = await addFiles(real, dropped, { collectionId, batchId });
        }
        if (links.length > 0 && !fromFiles)
          fromLinks = await addLinks(real, links, { collectionId, batchId });
        // A collection saved as a file has a question of its own; the toast speaks of the rest.
        const names = fromFiles?.failed.flatMap((f) => (f.reason === "collection" ? f.name : []));
        if (fromFiles && names?.length) {
          fromFiles = {
            ...fromFiles,
            failed: fromFiles.failed.filter((f) => f.reason !== "collection"),
          };
          setNewer({ names, others: fromFiles.added.length + (fromLinks?.added.length ?? 0) > 0 });
        }
        fromFiles = withMissing(fromFiles, named?.missing);
      } catch (e) {
        toast(`Could not add: ${errorText(e)}`);
        return null;
      }
      // Adding the same file as a save whose file is missing puts it back: such a duplicate is asked
      // about again, and one found since the add began is said as found, not as a duplicate.
      if (files && fromFiles) {
        await files.recheck(
          fromFiles.duplicates.map((d) => d.id).filter((id) => files.isMissing(id)),
        );
        const duplicates = fromFiles.duplicates.filter((d) => !files.foundSince(d.id, before));
        fromFiles = { ...fromFiles, duplicates };
      }
      return { files: fromFiles, links: fromLinks };
    },
    [real, files, toast, bringIn],
  );

  const add = useCallback(
    async ({ into = null, ...incoming }: Incoming) => {
      // A sample collection is not the person's: nothing is added to one.
      const target = samplesOpen() ? null : into;
      const saved = await save(incoming, target?.id);
      if (!saved) return;
      // Said for what shows as the add ends: the samples may have opened or gone since.
      const yours = samplesOpen();
      const said = addedToasts(saved.files, saved.links, yours ? null : target, yours);
      if (said?.show) {
        const ids = said.show;
        offerShow(toasts, said.title, said.description, () =>
          showOwn("all", { show: ids[0], select: ids }),
        );
      } else if (said) {
        const also = saved.files ? undefined : pictures(saved.links?.added ?? []);
        toast(said.title, said.undo, { on: real, description: said.description, also });
      }
    },
    [real, samplesOpen, save, toast, toasts, showOwn, pictures],
  );

  /** The open board, which takes what comes; undefined while something else does. */
  const onBoard = () => (o.board && !samplesOpen() ? o.board : undefined);
  const blocked = () => {
    const board = onBoard();
    // An item stands open over the board, or it is on its way in or out.
    return modalOpen() || o.closed || o.ownDrag() || (board !== undefined && !board.current);
  };
  const targetOf = (target: EventTarget | null) =>
    samplesOpen() ? dropTarget(target, [], null) : dropTarget(target, o.collections, o.open);
  const lit = useRef<HTMLElement | null>(null);
  const light = useCallback((el: HTMLElement | null) => {
    if (lit.current === el) return;
    lit.current?.removeAttribute("data-drop-target");
    el?.setAttribute("data-drop-target", "");
    lit.current = el;
  }, []);
  // Each element the drag enters is one more to leave before it has left the window.
  const depth = useRef(0);
  const end = () => {
    depth.current = 0;
    light(null);
    setDragging(null);
  };
  const onEnter = useEffectEvent((e: DragEvent) => {
    if (!carriesSaves(e.dataTransfer) || blocked()) return;
    depth.current++;
  });
  const onOver = useEffectEvent((e: DragEvent) => {
    if (!carriesSaves(e.dataTransfer)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = blocked() ? "none" : "copy";
    if (blocked()) return;
    const board = onBoard()?.current;
    if (board) {
      board.over(draggedFiles(e.dataTransfer?.items) || 1, pointOf(e));
      return;
    }
    const { el, into } = targetOf(e.target);
    light(el);
    const words = el && into ? dropWords(into, draggedFiles(e.dataTransfer?.items)) : null;
    setDragging((d) =>
      d?.label === words && d?.into?.id === into?.id ? d : { into, label: words, over: !!el },
    );
    point.current = { x: e.clientX, y: e.clientY };
    placeDropLabel(label.current, e.clientX, e.clientY);
  });
  const onLeave = useEffectEvent((e: DragEvent) => {
    if (!carriesSaves(e.dataTransfer)) return;
    depth.current = Math.max(0, depth.current - 1);
    if (depth.current > 0) return;
    onBoard()?.current?.out();
    end();
  });
  const onDrop = useEffectEvent((e: DragEvent) => {
    if (!carriesSaves(e.dataTransfer)) return;
    e.preventDefault();
    end();
    if (blocked()) return;
    const files = [...(e.dataTransfer?.files ?? [])];
    const links = droppedLinks(e.dataTransfer);
    const board = onBoard()?.current;
    if (board) toBoard(board, { files, native: host?.drop, links }, pointOf(e));
    else void add({ files, native: host?.drop, into: targetOf(e.target).into, links });
  });
  const toBoard = (board: BoardIntake, incoming: Incoming, at: BoardPoint | null) => {
    const { files = [], links = [] } = incoming;
    void board.take({
      files,
      count: files.length || links.length || 1,
      at,
      save: (fits) => save(incoming, undefined, fits),
    });
  };
  const onPaste = useEffectEvent((e: ClipboardEvent) => {
    // A paste into a text field belongs to the field, even when the clipboard also has files
    // (Finder puts the file and its name there); elsewhere files come first, then one address.
    if (isTextField(e.target) || modalOpen() || o.closed) return;
    const board = onBoard();
    if (board && !board.current) return;
    const take = (incoming: Incoming) => {
      e.preventDefault();
      if (board?.current) toBoard(board.current, incoming, null);
      else void add(incoming);
    };
    const pasted = [...(e.clipboardData?.files ?? [])];
    if (pasted.length > 0) {
      take({ files: pasted, native: host?.paste });
      return;
    }
    const url = pastedAddress(e.clipboardData);
    if (url) {
      take({ links: [{ url }] });
      return;
    }
    const words = e.clipboardData?.getData("text/plain").trim();
    if (!board?.current || !words) return;
    e.preventDefault();
    board.current.write(words);
  });
  useEffect(() => {
    const listeners = {
      dragenter: (e: DragEvent) => onEnter(e),
      dragover: (e: DragEvent) => onOver(e),
      dragleave: (e: DragEvent) => onLeave(e),
      drop: (e: DragEvent) => onDrop(e),
    };
    const paste = (e: ClipboardEvent) => onPaste(e);
    const types = Object.keys(listeners) as (keyof typeof listeners)[];
    for (const type of types) window.addEventListener(type, listeners[type]);
    window.addEventListener("paste", paste);
    return () => {
      light(null);
      for (const type of types) window.removeEventListener(type, listeners[type]);
      window.removeEventListener("paste", paste);
    };
  }, [light]);

  const onOpened = useEffectEvent((native: () => Promise<HostFiles>) => void add({ native }));
  useEffect(() => takeOpenedFiles(host, (native) => onOpened(native)), [host]);

  // Held while the host's picker is open: every Add (the toolbar, the palette, the menu bar, the
  // start's button) passes here, so a second one asks for no second panel.
  const choosing = useRef(false);
  const ask = useCallback(
    (picker: () => Promise<HostFiles>) => {
      if (choosing.current) return;
      choosing.current = true;
      const release = () => {
        choosing.current = false;
      };
      // Released when the picker settles (chosen, canceled or refused), and however the add ends.
      void add({ native: () => picker().finally(release) }).finally(release);
    },
    [add],
  );
  const choose = useCallback(() => {
    if (host) ask(() => host.choose());
    else input.current?.click();
  }, [ask, host]);
  const chooseFolders = useMemo(() => {
    const picker = host?.chooseFolders;
    return host && picker && (() => ask(() => picker.call(host)));
  }, [ask, host]);
  const addChosen = useCallback(
    (chosen: readonly IngestFile[]) => void add({ files: chosen }),
    [add],
  );

  return { choose, chooseFolders, dragging, label, point, input, addChosen, newer, newerSaid };
}

const pointOf = ({ clientX, clientY, metaKey }: DragEvent): BoardPoint => ({
  clientX,
  clientY,
  metaKey,
});

/** A toast whose Show acts once (a double click goes there once), after which it goes. */
function offerShow(
  toasts: Toasts,
  title: string,
  description: readonly string[] | undefined,
  onShow: () => void,
): void {
  let shown = false;
  const id = toasts.add({
    title,
    ...(description ? { description } : {}),
    actionProps: {
      children: "Show",
      onClick: () => {
        if (shown) return;
        shown = true;
        toasts.close(id);
        onShow();
      },
    },
  });
}

/** What shows while a drag from outside is over the window, and the browser's file picker. */
export function IntakeLayer({
  intake,
  starting,
  onUpdate,
}: {
  intake: Intake;
  /** Looks for a newer Squurl; absent where this copy does not check for updates. */
  onUpdate?: (() => void) | undefined;
  /** The start shows (All is empty): the drop draws its edge instead of a label in the middle. */
  starting: boolean;
}): ReactElement {
  const { dragging, label, point, input, addChosen, newer, newerSaid } = intake;
  const NewerCollection = usePart(smallPart, newer !== null)?.NewerCollection;
  return (
    <>
      {newer && NewerCollection ? (
        <NewerCollection files={newer} onUpdate={onUpdate} onClose={newerSaid} />
      ) : null}
      {dragging && starting && !dragging.over ? (
        <div className="sq-shell-drop-edge" aria-hidden="true" />
      ) : dragging ? (
        <div className="sq-shell-drop" aria-hidden="true">
          {dragging.over ? null : (
            <div className="sq-glass sq-shell-drop-label" data-shape="capsule">
              Drop to add to {dragging.into?.name ?? "your library"}
            </div>
          )}
        </div>
      ) : null}
      {dragging?.label || (dragging && starting) ? (
        <div
          ref={(el) => {
            label.current = el;
            placeDropLabel(el, point.current.x, point.current.y);
          }}
          className="sq-drag sq-shell-drop-pointer"
          aria-hidden="true"
        >
          <span className="sq-drag-label">{dragging.label ?? START_DROP}</span>
        </div>
      ) : null}
      <input
        ref={input}
        type="file"
        multiple
        accept={MEDIA_TYPES}
        className="sq-visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const chosen = [...(e.currentTarget.files ?? [])];
          e.currentTarget.value = "";
          addChosen(chosen);
        }}
      />
    </>
  );
}
