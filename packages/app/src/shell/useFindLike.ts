// A picture dropped on the search, or pasted into it while it is empty: the search is for what looks
// like it, and nothing is saved unless the person asks. What it takes is ../find, fetched for it.
import type { CoreClient } from "@squurl/core-client";
import { pictureOf } from "@squurl/data";
import { createElement, type ReactElement, useCallback, useEffect, useRef, useState } from "react";
import type { Held } from "../find/asked.ts";
import { usePart } from "../lazy.ts";
import { doWith } from "./acts.ts";
import { useEvent } from "./hooks.ts";
import { findPart } from "./parts.ts";
import type { Incoming } from "./useIntake.tsx";
import type { LibraryView } from "./useLibraryView.ts";
import { NO_SEARCH } from "./useSearchConditions.tsx";
import type { Toast } from "./useUndoLog.ts";
import { searchOf } from "./views.ts";

export interface FindLike {
  /** Whether the search takes a picture at this point of a drag: only where it says that it does. */
  isAt(e: DragEvent): boolean;
  /** Whether a paste into a text field is a picture for the search. */
  isFor(e: ClipboardEvent): boolean;
  take(incoming: Incoming): void;
  /** Saves the picture after all. */
  save(): void;
  /** What stands in the search's place meanwhile. */
  layer: ReactElement | null;
}

export function useFindLike(o: {
  /** The person's own library. */
  client: CoreClient;
  /** The search stands in the window, over a library with something in it. */
  on: boolean;
  /** A drag from outside is over the window: whether it has files, and is on the search. */
  dragging: { files: boolean; atSearch: boolean } | null;
  view: LibraryView;
  toast: Toast;
  add(incoming: Incoming): Promise<unknown>;
}): FindLike {
  const { client, on, dragging, view: at, toast, add } = o;
  const over = on && dragging?.files === true;
  const [reading, setReading] = useState(false);
  const chip = pictureOf(at.search.chips)?.id;
  const Part = usePart(findPart, over || reading || chip !== undefined);
  const turn = useRef(0);
  const held = useRef<Held | null>(null);
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const release = useCallback(() => {
    held.current?.release(saving.current);
    held.current = null;
  }, []);
  // Its search has ended, or has become another's.
  useEffect(() => {
    if (held.current && held.current.id !== chip) release();
  }, [chip, release]);
  const stop = useCallback(() => {
    turn.current++;
    setReading(false);
  }, []);
  useEffect(() => {
    if (!on) stop();
  }, [on, stop]);
  useEffect(
    () => () => {
      turn.current++;
      release();
    },
    [release],
  );

  const take = useEvent(({ files = [], native }: Incoming) => {
    const mine = ++turn.current;
    const named = native?.() ?? null;
    named?.catch(() => {});
    setReading(true);
    void doWith(findPart, (part) =>
      part.askAbout({ client, named, files }, `picture-${mine}`),
    ).then((answer) => {
      if (!answer) void named?.then((n) => n.done?.()).catch(() => {});
      if (mine !== turn.current) {
        if (answer && "held" in answer) answer.held.release(Promise.resolve());
        return;
      }
      setReading(false);
      if (!answer) return;
      if ("not" in answer) toast(answer.not.title, undefined, { description: answer.not.lines });
      else {
        release();
        held.current = answer.held;
        show(answer.chip);
      }
    });
  });
  const show = useEvent((picture: NonNullable<ReturnType<typeof pictureOf>>) => {
    // What a kept search asks for is its own, so this is a search of the library.
    if (searchOf(at.view)) at.go({ view: "all", search: { ...NO_SEARCH, chips: [picture] } });
    else at.search.add(picture);
  });
  const save = useEvent(() => {
    if (held.current) saving.current = add(held.current.incoming);
  });

  const state = over ? (dragging.atSearch ? "over" : "offered") : reading ? "reading" : null;
  return {
    isAt: (e) => over && Part?.isOnField(e.clientX, e.clientY) === true,
    isFor: (e) => on && isPicturePaste(e),
    take,
    save,
    layer: Part && state ? createElement(Part.FindField, { state, onStop: stop }) : null,
  };
}

/**
 * A picture pasted into the search while that is empty. Words that came with it are the field's own,
 * unless they only name the file or say where the picture is: a copied table is a picture as well.
 */
function isPicturePaste(e: ClipboardEvent): boolean {
  const field = e.target;
  if (!(field instanceof HTMLInputElement) || field.value !== "") return false;
  if (!field.closest(".sq-shell-search")) return false;
  const files = e.clipboardData?.files ?? [];
  const words = e.clipboardData?.getData("text/plain").trim() ?? "";
  const [file] = files;
  if (!file || files.length > 1 || !file.type.startsWith("image/")) return false;
  return words === "" || words === file.name || /^https?:\/\/\S+$/.test(words);
}
