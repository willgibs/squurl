// The changes made in this session, for Undo: from each change's own toast and with Cmd+Z. Every
// change a person makes says so through `toast`, whichever part of the app made it.
import type { ActivityID } from "@squurl/api/types";
import { type CoreClient, CoreError } from "@squurl/core-client";
import { undo } from "@squurl/data";
import type { createToastManager } from "@squurl/ui";
import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import { errorText } from "./messages.ts";

export type Toasts = ReturnType<typeof createToastManager>;

/** What a toast may have beside its title. */
export interface ToastMore {
  /** The library the change was made in: the one that shows, unless it says otherwise. */
  on?: CoreClient;
  description?: readonly string[] | undefined;
  /** Runs once the change has been undone, from the toast or by Cmd+Z alike. */
  onUndone?: (() => void) | undefined;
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
  /** Undoes the latest change of the library that shows. */
  undoLatest(): void;
  canUndo(): boolean;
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
  announce(text: string): void;
}): UndoLog {
  const { toasts, real, shown, announce } = o;
  const [session] = useState(() => new UndoSession(toasts, announce));
  // Before the next frame, so no toast of the samples outlives them.
  useLayoutEffect(() => {
    if (shown === real) return;
    return () => session.end(shown);
  }, [session, shown, real]);

  const toast = useCallback<Toast>(
    (title, activityIds = [], { on = shown, description, onUndone } = {}) => {
      const change = session.record(on, activityIds, onUndone);
      if (change) session.offer(change, title, "Undo", description);
      else toasts.add({ title, ...(description ? { description } : {}) });
    },
    [toasts, session, shown],
  );
  const record = useCallback<UndoLog["record"]>(
    (activityIds, onUndone) => void session.record(real, activityIds, onUndone),
    [session, real],
  );
  return useMemo(
    () => ({
      toast,
      record,
      begin: (change, undoing) => session.begin(shown, change, undoing),
      latest: () => session.latest(shown),
      undoLatest: () => session.undoLatest(shown),
      canUndo: () => session.latest(shown) !== undefined,
      offering: session.isOffering,
      onOfferGone: session.onOfferGone,
    }),
    [toast, record, session, shown],
  );
}

/** How many of a library's changes Cmd+Z can reach back through. */
const LIMIT = 100;

interface Change {
  on: CoreClient;
  /** Oldest first; each leaves as it is undone, so trying again sends only the rest. */
  activityIds: ActivityID[];
  /** Undone, or on its way: nothing sends it again. */
  undone: boolean;
  /** The toast that offers it, closed once it is sent. */
  toastId?: string;
  onUndone: (() => void) | undefined;
  /** Not answered by the core yet: its undo waits for this, which never rejects. */
  made?: Promise<void>;
  undoing?: Undoing | undefined;
}

/**
 * The core will not undo this change however often it is asked (something changed since, or its
 * record is gone). Kept on the log, it would stand before every earlier change.
 */
const refusedForGood = (e: unknown) =>
  e instanceof CoreError && (e.code === "CONFLICT" || e.code === "NOT_FOUND");

class UndoSession {
  /** Oldest first. Each change is undone once, from its toast or from the keyboard. */
  private readonly logs = new WeakMap<CoreClient, Change[]>();
  /**
   * Undos of one library run one after another. One that never answers in the samples (they were
   * left while it ran, and their core ended) never holds up one in the person's own.
   */
  private readonly chains = new WeakMap<CoreClient, Promise<void>>();
  private readonly ended = new WeakSet<CoreClient>();
  private readonly listeners = new Set<() => void>();
  /** How many Undo toasts are showing. */
  private offered = 0;

  constructor(
    private readonly toasts: Toasts,
    private readonly announce: (text: string) => void,
  ) {}

  /** Null for a change of samples already left: it has no log. */
  record(
    on: CoreClient,
    activityIds: readonly ActivityID[],
    onUndone: (() => void) | undefined,
  ): Change | null {
    if (activityIds.length === 0 || this.ended.has(on)) return null;
    return this.log({ on, activityIds: [...activityIds], undone: false, onUndone });
  }

  begin(on: CoreClient, made: Promise<readonly ActivityID[]>, undoing: Undoing | undefined): void {
    if (this.ended.has(on)) return;
    const change: Change = { on, activityIds: [], undone: false, onUndone: undefined, undoing };
    change.made = made.then(
      (ids) => void change.activityIds.push(...ids),
      () => {
        change.undone = true;
      },
    );
    this.log(change);
  }

  private log(change: Change): Change {
    const log = this.logs.get(change.on) ?? [];
    this.logs.set(change.on, log);
    log.push(change);
    if (log.length > LIMIT) log.splice(0, log.length - LIMIT);
    return change;
  }

  latest(on: CoreClient): Change | undefined {
    return this.logs.get(on)?.findLast((c) => !c.undone);
  }

  undoLatest(on: CoreClient): void {
    const change = this.latest(on);
    if (change) this.run(change);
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

  isOffering = (): boolean => this.offered > 0;

  onOfferGone = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private run(change: Change): void {
    if (change.undone) return;
    change.undone = true;
    if (change.toastId) this.toasts.close(change.toastId);
    const send = async () => {
      await change.made;
      for (let id = change.activityIds.at(-1); id; id = change.activityIds.at(-1)) {
        await undo(change.on, [id]);
        change.activityIds.pop();
      }
    };
    const before = this.chains.get(change.on) ?? Promise.resolve();
    const sent = () => before.then(send);
    this.chains.set(
      change.on,
      (change.undoing?.(sent) ?? sent().then(() => undefined)).then(
        (said) => {
          change.onUndone?.();
          this.announce(said ?? "Undone");
        },
        (e: unknown) => {
          const title = `Could not undo: ${errorText(e)}`;
          if (refusedForGood(e)) {
            this.toasts.add({ title });
            return;
          }
          // Still on the log in its own place: Cmd+Z or the toast sends it again.
          change.undone = false;
          this.offer(change, title, "Try Again");
        },
      ),
    );
  }

  /** The library has gone: nothing of it can be undone, and its toasts go. */
  end(on: CoreClient): void {
    this.ended.add(on);
    for (const change of this.logs.get(on) ?? []) {
      change.undone = true;
      if (change.toastId) this.toasts.close(change.toastId);
    }
    this.logs.delete(on);
  }
}
