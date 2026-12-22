// Saves that come in by hand: a drop from outside the window, a paste, Add, and files opened with
// the app. Whatever the way, `add` sends them to the person's own library and says so once.
import type { Collection } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import {
  type AddReport,
  addFiles,
  addLinks,
  addPaths,
  type IngestFile,
  type IngestLink,
  type MissingFiles,
} from "@squurl/data";
import { modalOpen } from "@squurl/ui";
import {
  type ReactElement,
  type RefObject,
  useCallback,
  useEffect,
  useEffectEvent,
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
import { takeOpenedFiles } from "./opened.ts";
import type { Revealer } from "./useReveal.ts";
import type { Toast, Toasts } from "./useUndoLog.ts";

/** What comes in: files the page read, or the host's own answer, and addresses the page read. */
interface Incoming {
  files?: readonly IngestFile[];
  /** Asks the host, which names files by path; with none, the event's `files` are read. */
  native?: (() => Promise<HostFiles>) | undefined;
  /** The collection a drop went to. */
  into?: DropInto | null;
  /** Used when the host gave nothing. */
  links?: readonly IngestLink[];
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
  dragging: Dragging | null;
  /** For IntakeLayer. */
  label: RefObject<HTMLDivElement | null>;
  point: RefObject<{ x: number; y: number }>;
  input: RefObject<HTMLInputElement | null>;
  addChosen(files: readonly IngestFile[]): void;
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
  ownDrag(): boolean;
  toast: Toast;
  toasts: Toasts;
  /** For Show, on the toast of an add made while the samples show. */
  showOwn: Revealer["showOwn"];
}): Intake {
  const { real, host, samplesOpen, files, toast, toasts, showOwn } = o;
  const [dragging, setDragging] = useState<Dragging | null>(null);
  // Where the pointer is, and the words that follow it: moved straight on the element, never by a
  // render.
  const point = useRef({ x: 0, y: 0 });
  const label = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const add = useCallback(
    async ({ files: dropped = [], native, into = null, links: pageLinks = [] }: Incoming) => {
      let fromFiles: AddReport | null = null;
      let fromLinks: AddReport | null = null;
      // A sample collection is not the person's: nothing is added to one.
      const target = samplesOpen() ? null : into;
      const collectionId = target?.id;
      const before = files?.mark() ?? 0;
      try {
        const named = native ? await native() : null;
        if (named && named.paths.length > 0) {
          try {
            fromFiles = await addPaths(real, named.paths, { collectionId, source: named.source });
          } finally {
            named.done?.();
          }
        } else if (dropped.length > 0) {
          fromFiles = await addFiles(real, dropped, { collectionId });
        }
        const links = named ? (named.links ?? []) : fromFiles ? [] : pageLinks;
        if (links.length > 0 && !fromFiles)
          fromLinks = await addLinks(real, links, { collectionId });
        fromFiles = withMissing(fromFiles, named?.missing);
      } catch (e) {
        toast(`Could not add: ${errorText(e)}`);
        return;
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
      // Said for what shows as the add ends: the samples may have opened or gone since.
      const yours = samplesOpen();
      const said = addedToasts(fromFiles, fromLinks, yours ? null : target, yours);
      if (said?.show) {
        const ids = said.show;
        offerShow(toasts, said.title, said.description, () =>
          showOwn("all", { show: ids[0], select: ids }),
        );
      } else if (said)
        toast(said.title, said.activityIds, { on: real, description: said.description });
    },
    [real, samplesOpen, files, toast, toasts, showOwn],
  );

  const blocked = () => modalOpen() || o.closed || o.ownDrag();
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
    if (depth.current === 0) end();
  });
  const onDrop = useEffectEvent((e: DragEvent) => {
    if (!carriesSaves(e.dataTransfer)) return;
    e.preventDefault();
    end();
    if (blocked()) return;
    void add({
      files: [...(e.dataTransfer?.files ?? [])],
      native: host?.drop,
      into: targetOf(e.target).into,
      links: droppedLinks(e.dataTransfer),
    });
  });
  const onPaste = useEffectEvent((e: ClipboardEvent) => {
    // A paste into a text field belongs to the field, even when the clipboard also has files
    // (Finder puts the file and its name there); elsewhere files come first, then one address.
    if (isTextField(e.target) || modalOpen() || o.closed) return;
    const pasted = [...(e.clipboardData?.files ?? [])];
    if (pasted.length > 0) {
      e.preventDefault();
      void add({ files: pasted, native: host?.paste });
      return;
    }
    const url = pastedAddress(e.clipboardData);
    if (!url) return;
    e.preventDefault();
    void add({ links: [{ url }] });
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
  const choose = useCallback(() => {
    if (!host) {
      input.current?.click();
      return;
    }
    if (choosing.current) return;
    choosing.current = true;
    const release = () => {
      choosing.current = false;
    };
    // Released when the picker settles (chosen, canceled or refused), and however the add ends.
    void add({ native: () => host.choose().finally(release) }).finally(release);
  }, [add, host]);
  const addChosen = useCallback(
    (chosen: readonly IngestFile[]) => void add({ files: chosen }),
    [add],
  );

  return { choose, dragging, label, point, input, addChosen };
}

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
}: {
  intake: Intake;
  /** The start shows (All is empty): the drop draws its edge instead of a label in the middle. */
  starting: boolean;
}): ReactElement {
  const { dragging, label, point, input, addChosen } = intake;
  return (
    <>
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
        accept="image/*,video/*"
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
