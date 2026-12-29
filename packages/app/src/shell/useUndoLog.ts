// The changes made in this session, for Undo: from each change's own toast and with Cmd+Z, and for
// Redo with Shift+Cmd+Z, which undoes the undo. Every change a person makes says so through `toast`,
// whichever part of the app made it; a gesture on a board is on the log without one.
//
// Undo and Redo keep to what is on screen. On an open board they go through what was done to that
// board; everywhere else they pass over the gestures made on boards, which nobody would see undone.
import type { ActivityID, BoardID, UndoTarget } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import type { createToastManager, ToastAlso } from "@squurl/ui";
import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import { doWith } from "./acts.ts";
import { type Doing, doingPart } from "./parts.ts";
import type { UndoSession } from "./undoSession.ts";

export type Toasts = ReturnType<typeof createToastManager>;

/** What a toast may have beside its title. */
export interface ToastMore {
  /** The library the change was made in: the one that shows, unless it says otherwise. */
  on?: CoreClient;
  description?: readonly string[] | undefined;
  /** A second thing to do with what was changed, before Undo. */
  also?: ToastAlso | undefined;
  /** Runs once the change has been undone, from the toast or by Cmd+Z alike. */
  onUndone?: (() => void) | undefined;
  /** The board it changed or made, when that is not the one that is open. */
  board?: BoardID | undefined;
}

/** Runs a change's undo where the change is shown, and gives the words that say it was undone. */
export type Undoing = (undo: () => Promise<void>) => Promise<string | undefined>;

/**
 * What takes a change back: a person's action whole, by its batch or its one activity, or several
 * activities one after another, the last first.
 */
export type Undoable = UndoTarget | readonly ActivityID[];

/** Says what happened. With what takes it back it offers Undo and is on the log for Cmd+Z. */
export type Toast = (title: string, undoable?: Undoable, more?: ToastMore) => void;

/**
 * What says for itself how its undo goes, which can take long: nothing waits for it, and the log
 * has no words for it.
 */
export interface Apart {
  onSent(): void;
  onDone(): void;
  onRefused(error: unknown): void;
  /** Whether it can be done again, asked once it is undone. */
  again(): boolean;
}

export interface UndoLog {
  toast: Toast;
  /** Puts a change of the person's own library on the log without a toast. */
  record(undoable: Undoable, onUndone?: () => void, apart?: Apart): void;
  /**
   * Puts a change of the library that shows on the log as it is asked for, without a toast, so
   * Cmd+Z right after the key that made it undoes it. One the core refuses leaves the log.
   */
  begin(change: Promise<Undoable | undefined>, undoing?: Undoing): void;
  /** The latest change of the library that shows, or none: to tell one from another. */
  latest(): object | undefined;
  /** Puts a gesture on a board of the library that shows on the log. */
  recordOnBoard(board: BoardID, activityIds: readonly ActivityID[]): void;
  /** Counts more activities to the latest change of `board` that has a toast: its first name, say. */
  join(board: BoardID, activityIds: readonly ActivityID[]): boolean;
  /** Counts more activities to the change of the library that shows that has `first` among its own. */
  joinTo(first: ActivityID, activityIds: readonly ActivityID[]): boolean;
  /**
   * Undoes a change of the person's own library now, whatever was done after it: the one on the log
   * when it is there, so Cmd+Z does not send it again.
   */
  takeBack(change: UndoTarget, apart: Apart): void;
  /** A change of the person's own library was undone from somewhere else: nothing sends it again. */
  tookBack(change: UndoTarget): void;
  /** Undoes the latest change of the library that shows, or of the board that is open. */
  undoLatest(): void;
  canUndo(): boolean;
  /** Does again what was undone last. */
  redoLatest(): void;
  canRedo(): boolean;
  /** Calls `listener` whenever something is put on the log, undone or done again. */
  onChange(listener: () => void): () => void;
  /** An Undo toast is showing. */
  offering(): boolean;
  /** Calls `listener` each time an Undo toast has gone; returns the unsubscribe. */
  onOfferGone(listener: () => void): () => void;
}

/**
 * One log for each library: the person's own, which waits while the samples show, and the samples',
 * which ends with them.
 */
export function useUndoLog(o: {
  toasts: Toasts;
  /** The person's own library. */
  real: CoreClient;
  /** The library that shows: `real`, or the samples. */
  shown: CoreClient;
  /** The board that is open, as of the call. */
  board(): BoardID | null;
  announce(text: string): void;
}): UndoLog {
  const { toasts, real, shown, board: openBoard, announce } = o;
  const [log] = useState(() => laterLog((d) => new d.UndoSession(toasts, announce, openBoard)));
  // Before the next frame, so no toast of the samples outlives them.
  useLayoutEffect(() => {
    if (shown === real) return;
    return () => log.now()?.end(shown);
  }, [log, shown, real]);

  const toast = useCallback<Toast>(
    (
      title,
      undoable = [],
      { on = shown, description, also, onUndone, board = openBoard() ?? undefined } = {},
    ) => {
      const plain = () => void toasts.add({ title, ...(description ? { description } : {}) });
      if (!("kind" in undoable) && undoable.length === 0) return plain();
      log.soon((session) => {
        const change = session.record(on, undoable, { onUndone, board });
        if (!change) return plain();
        change.says = title;
        session.offer(change, title, "Undo", description, also);
      });
    },
    [toasts, log, shown, openBoard],
  );
  const record = useCallback<UndoLog["record"]>(
    (undoable, onUndone, apart) => log.soon((s) => s.record(real, undoable, { onUndone, apart })),
    [log, real],
  );
  return useMemo(
    () => ({
      toast,
      record,
      begin: (change, undoing) => log.soon((s) => s.begin(shown, change, undoing)),
      latest: () => log.now()?.latest(shown, openBoard()),
      recordOnBoard: (board, activityIds) =>
        log.soon((s) => s.record(shown, activityIds, { board, gesture: true })),
      join: (board, activityIds) => log.now()?.join(shown, board, activityIds) ?? false,
      joinTo: (first, activityIds) => log.now()?.joinTo(shown, first, activityIds) ?? false,
      takeBack: (change, apart) => log.soon((s) => s.takeBack(real, change, apart)),
      tookBack: (change) => log.now()?.tookBack(real, change),
      undoLatest: () => {
        const board = openBoard();
        log.soon((s) => s.undoLatest(shown, board));
      },
      canUndo: () => log.now()?.latest(shown, openBoard()) !== undefined,
      redoLatest: () => log.now()?.redoLatest(shown, openBoard()),
      canRedo: () => log.now()?.latestUndone(shown, openBoard()) !== undefined,
      onChange: (listener) => log.heard((s) => s.onChange(listener)),
      offering: () => log.now()?.isOffering() ?? false,
      onOfferGone: (listener) => log.heard((s) => s.onOfferGone(listener)),
    }),
    [toast, record, log, real, shown, openBoard],
  );
}

/** The session, whose code comes just after the first screen (doing.ts): before that nothing was done. */
function laterLog(make: (doing: Doing) => UndoSession) {
  let made: UndoSession | undefined;
  const now = (): UndoSession | undefined => {
    const doing = made ? null : doingPart.ready();
    if (doing) made = make(doing);
    return made;
  };
  return {
    now,
    /** At once where its code is here, as it is while an act runs: an undo that waits in the acts' line
     * would else come first. Before that in its turn (acts.ts). */
    soon(run: (session: UndoSession) => unknown): void {
      const session = now();
      if (session) run(session);
      else
        void doWith(doingPart, () => {
          const session = now();
          if (session) run(session);
        });
    },
    /** Listens from now on, or from when its code is here. Returns how to stop. */
    heard(listen: (session: UndoSession) => () => void): () => void {
      const start = () => {
        const session = now();
        if (session) stop = listen(session);
      };
      let stop = doingPart.subscribe(() => {
        stop();
        start();
      });
      if (now()) {
        stop();
        start();
      }
      return () => stop();
    },
  };
}
