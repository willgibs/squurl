// The changes made in this session, for Undo: from each change's own toast and with Cmd+Z, and for
// Redo with Shift+Cmd+Z, which undoes the undo. Every change a person makes says so through `toast`,
// whichever part of the app made it; a gesture on a board is on the log without one.
//
// Undo and Redo keep to what is on screen. On an open board they go through what was done to that
// board; everywhere else they pass over the gestures made on boards, which nobody would see undone.
import type { ActivityID, BoardID } from "@squurl/api/types";
import { type CoreClient, CoreError } from "@squurl/core-client";
import { undo } from "@squurl/data";
import type { createToastManager } from "@squurl/ui";
import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import { refusalText } from "./messages.ts";

export type Toasts = ReturnType<typeof createToastManager>;

/** What a toast may have beside its title. */
export interface ToastMore {
  /** The library the change was made in: the one that shows, unless it says otherwise. */
  on?: CoreClient;
  description?: readonly string[] | undefined;
  /** Runs once the change has been undone, from the toast or by Cmd+Z alike. */
  onUndone?: (() => void) | undefined;
  /** The board it changed or made, when that is not the one that is open. */
  board?: BoardID | undefined;
}

/** Runs a change's undo where the change is shown, and gives the words that say it was undone. */
export type Undoing = (undo: () => Promise<void>) => Promise<string | undefined>;

/** Says what happened. With the change's activities it offers Undo and is on the log for Cmd+Z. */
export type Toast = (title: string, activityIds?: readonly ActivityID[], more?: ToastMore) => void;

export interface UndoLog {
  toast: Toast;
  /** Puts a change of the person's own library on the log without a toast. */
  record(activityIds: readonly ActivityID[], onUndone?: () => void): void;
  /**
   * Puts a change of the library that shows on the log as it is asked for, without a toast, so
   * Cmd+Z right after the key that made it undoes it. One the core refuses leaves the log.
   */
  begin(change: Promise<readonly ActivityID[]>, undoing?: Undoing): void;
  /** The latest change of the library that shows, or none: to tell one from another. */
  latest(): object | undefined;
  /** Puts a gesture on a board of the library that shows on the log. */
  recordOnBoard(board: BoardID, activityIds: readonly ActivityID[]): void;
  /** Counts more activities to the latest change of `board` that has a toast: its first name, say. */
  join(board: BoardID, activityIds: readonly ActivityID[]): boolean;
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
  const [session] = useState(() => new UndoSession(toasts, announce));
  // Before the next frame, so no toast of the samples outlives them.
  useLayoutEffect(() => {
    if (shown === real) return;
    return () => session.end(shown);
  }, [session, shown, real]);

  const toast = useCallback<Toast>(
    (
      title,
      activityIds = [],
      { on = shown, description, onUndone, board = openBoard() ?? undefined } = {},
    ) => {
      const change = session.record(on, activityIds, { onUndone, board });
      if (change) session.offer(change, title, "Undo", description);
      else toasts.add({ title, ...(description ? { description } : {}) });
    },
    [toasts, session, shown, openBoard],
  );
  const record = useCallback<UndoLog["record"]>(
    (activityIds, onUndone) => void session.record(real, activityIds, { onUndone }),
    [session, real],
  );
  return useMemo(
    () => ({
      toast,
      record,
      begin: (change, undoing) => session.begin(shown, change, undoing),
      latest: () => session.latest(shown, openBoard()),
      recordOnBoard: (board, activityIds) =>
        void session.record(shown, activityIds, { board, gesture: true }),
      join: (board, activityIds) => session.join(shown, board, activityIds),
      undoLatest: () => session.undoLatest(shown, openBoard()),
      canUndo: () => session.latest(shown, openBoard()) !== undefined,
      redoLatest: () => session.redoLatest(shown, openBoard()),
      canRedo: () => session.latestUndone(shown, openBoard()) !== undefined,
      onChange: session.onChange,
      offering: session.isOffering,
      onOfferGone: session.onOfferGone,
    }),
    [toast, record, session, shown, openBoard],
  );
}

/** How many of a library's changes Cmd+Z can reach back through. */
const LIMIT = 100;

/** What a change says about itself beside its activities. */
export interface About {
  onUndone?: (() => void) | undefined;
  board?: BoardID | undefined;
  /** Made on the board itself: undone there, and nowhere else. */
  gesture?: boolean;
}

export interface Change extends About {
  on: CoreClient;
  /** Oldest first; each leaves as it is undone, so trying again sends only the rest. */
  activityIds: ActivityID[];
  /** The activities of its undo, oldest first: undoing them does it again. */
  undos: ActivityID[];
  /** Undone, or on its way: nothing sends it again. */
  undone: boolean;
  /** Counts up with each undo, for the order Redo goes in; 0 for what cannot be done again. */
  undoneAt: number;
  /** The toast that offers it, closed once it is sent. */
  toastId?: string;
  /** Not answered by the core yet: its undo waits for this, which never rejects. */
  made?: Promise<void>;
  /** Where it is undone is a place of its own (Sort), so it is not done again from anywhere else. */
  undoing?: Undoing | undefined;
}

/** Whether Undo and Redo reach a change from `board`, or from outside any board (null). */
const reachable = (c: Change, board: BoardID | null): boolean =>
  board === null ? !c.gesture : c.board === board;

/**
 * The core will not undo this change however often it is asked (something changed since, or its
 * record is gone). Kept on the log, it would stand before every earlier change. A full board is no
 * such reason: there can be room on it again.
 */
const refusedForGood = (e: unknown) =>
  e instanceof CoreError &&
  (e.code === "CONFLICT" || e.code === "NOT_FOUND") &&
  e.error.details?.reason !== "board_full";

export class UndoSession {
  /** Oldest first. Each change is undone once, from its toast or from the keyboard. */
  private readonly logs = new WeakMap<CoreClient, Change[]>();
  /**
   * Undos of one library run one after another. One that never answers in the samples (they were
   * left while it ran, and their core ended) never holds up one in the person's own.
   */
  private readonly chains = new WeakMap<CoreClient, Promise<void>>();
  private readonly ended = new WeakSet<CoreClient>();
  private readonly listeners = new Set<() => void>();
  private readonly watchers = new Set<() => void>();
  /** How many Undo toasts are showing. */
  private offered = 0;
  private undos = 0;

  constructor(
    private readonly toasts: Toasts,
    private readonly announce: (text: string) => void,
  ) {}

  /** Null for a change of samples already left: it has no log. */
  record(on: CoreClient, activityIds: readonly ActivityID[], about: About): Change | null {
    if (activityIds.length === 0 || this.ended.has(on)) return null;
    return this.log({
      ...about,
      on,
      activityIds: [...activityIds],
      undos: [],
      undone: false,
      undoneAt: 0,
    });
  }

  begin(on: CoreClient, made: Promise<readonly ActivityID[]>, undoing: Undoing | undefined): void {
    if (this.ended.has(on)) return;
    const change: Change = {
      on,
      activityIds: [],
      undos: [],
      undone: false,
      undoneAt: 0,
      undoing,
    };
    change.made = made.then(
      (ids) => void change.activityIds.push(...ids),
      () => {
        change.undone = true;
        change.undoneAt = 0;
        this.changed();
      },
    );
    this.log(change);
  }

  private log(change: Change): Change {
    const log = this.logs.get(change.on) ?? [];
    this.logs.set(change.on, log);
    // Something new was done: what was undone where this shows cannot be done again over it.
    for (const c of log) {
      if (c.undoneAt > 0 && (change.gesture ? c.board === change.board : true)) c.undoneAt = 0;
    }
    log.push(change);
    this.changed();
    if (log.length > LIMIT) log.splice(0, log.length - LIMIT);
    return change;
  }

  join(on: CoreClient, board: BoardID, activityIds: readonly ActivityID[]): boolean {
    const change = this.logs.get(on)?.findLast((c) => c.board === board && !c.gesture);
    if (!change || change.undone) return false;
    change.activityIds.push(...activityIds);
    return true;
  }

  latest(on: CoreClient, board: BoardID | null): Change | undefined {
    return this.logs.get(on)?.findLast((c) => !c.undone && reachable(c, board));
  }

  latestUndone(on: CoreClient, board: BoardID | null): Change | undefined {
    let last: Change | undefined;
    for (const c of this.logs.get(on) ?? []) {
      if (c.undoneAt > (last?.undoneAt ?? 0) && reachable(c, board)) last = c;
    }
    return last;
  }

  undoLatest(on: CoreClient, board: BoardID | null): void {
    const change = this.latest(on, board);
    if (change) this.run(change);
  }

  redoLatest(on: CoreClient, board: BoardID | null): void {
    const change = this.latestUndone(on, board);
    if (change) this.redo(change);
  }

  /** A toast whose button undoes `change`. */
  offer(change: Change, title: string, button: string, description?: readonly string[]): void {
    this.offered++;
    change.toastId = this.toasts.add({
      title,
      ...(description ? { description } : {}),
      actionProps: { children: button, onClick: () => this.run(change) },
      onClose: () => {
        this.offered = Math.max(0, this.offered - 1);
        for (const gone of this.listeners) gone();
      },
    });
  }

  onChange = (listener: () => void): (() => void) => {
    this.watchers.add(listener);
    return () => this.watchers.delete(listener);
  };
  private changed(): void {
    for (const fn of [...this.watchers]) fn();
  }

  isOffering = (): boolean => this.offered > 0;

  onOfferGone = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private run(change: Change): void {
    if (change.undone) return;
    change.undone = true;
    if (!change.undoing) change.undoneAt = ++this.undos;
    this.changed();
    if (change.toastId) this.toasts.close(change.toastId);
    const before = this.chains.get(change.on) ?? Promise.resolve();
    const sent = async () => {
      await before;
      await change.made;
      await this.send(change.on, change.activityIds, change.undos);
    };
    this.chains.set(
      change.on,
      (change.undoing?.(sent) ?? sent().then(() => undefined)).then(
        (said) => {
          change.onUndone?.();
          this.announce(said ?? "Undone");
        },
        (e: unknown) => {
          change.undoneAt = 0;
          const title = `Could not undo: ${refusalText(e)}`;
          if (refusedForGood(e)) this.toasts.add({ title });
          else {
            // Still on the log in its own place: Cmd+Z or the toast sends it again.
            change.undone = false;
            this.offer(change, title, "Try Again");
          }
          this.changed();
        },
      ),
    );
  }

  /** The undo of an undo, after which the change is on the log again in its own place. */
  private redo(change: Change): void {
    const at = change.undoneAt;
    change.undoneAt = 0;
    this.changed();
    const before = this.chains.get(change.on) ?? Promise.resolve();
    this.chains.set(
      change.on,
      before
        .then(() => this.send(change.on, change.undos, change.activityIds))
        .then(
          () => {
            change.undone = false;
            this.changed();
            this.announce("Redone");
          },
          (e: unknown) => {
            if (!refusedForGood(e)) change.undoneAt = at;
            this.changed();
            this.toasts.add({ title: `Could not redo: ${refusalText(e)}` });
          },
        ),
    );
  }

  /** Undoes `from`, the last first; what records that goes to `to`. */
  private async send(on: CoreClient, from: ActivityID[], to: ActivityID[]): Promise<void> {
    for (let id = from.at(-1); id; id = from.at(-1)) {
      to.push(...(await undo(on, [id])));
      from.pop();
    }
  }

  /** The library has gone: nothing of it can be undone, and its toasts go. */
  end(on: CoreClient): void {
    this.ended.add(on);
    for (const change of this.logs.get(on) ?? []) {
      change.undone = true;
      change.undoneAt = 0;
      if (change.toastId) this.toasts.close(change.toastId);
    }
    this.logs.delete(on);
  }
}
