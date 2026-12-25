// The changes made in this session, for Undo: from each change's own toast and with Cmd+Z, and for
// Redo with Shift+Cmd+Z, which undoes the undo. Every change a person makes says so through `toast`,
// whichever part of the app made it; a gesture on a board is on the log without one.
//
// Undo and Redo keep to what is on screen. On an open board they go through what was done to that
// board; everywhere else they pass over the gestures made on boards, which nobody would see undone.
import type { ActivityID, BoardID, UndoTarget } from "@squurl/api/types";
import { type CoreClient, CoreError } from "@squurl/core-client";
import { undo } from "@squurl/data";
import type { createToastManager, ToastAlso } from "@squurl/ui";
import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import { refusalText } from "./messages.ts";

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
  const [session] = useState(() => new UndoSession(toasts, announce, openBoard));
  // Before the next frame, so no toast of the samples outlives them.
  useLayoutEffect(() => {
    if (shown === real) return;
    return () => session.end(shown);
  }, [session, shown, real]);

  const toast = useCallback<Toast>(
    (
      title,
      undoable = [],
      { on = shown, description, also, onUndone, board = openBoard() ?? undefined } = {},
    ) => {
      const change = session.record(on, undoable, { onUndone, board });
      if (change) {
        change.says = title;
        session.offer(change, title, "Undo", description, also);
      } else toasts.add({ title, ...(description ? { description } : {}) });
    },
    [toasts, session, shown, openBoard],
  );
  const record = useCallback<UndoLog["record"]>(
    (undoable, onUndone, apart) => void session.record(real, undoable, { onUndone, apart }),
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
      joinTo: (first, activityIds) => session.joinTo(shown, first, activityIds),
      takeBack: (change, apart) => session.takeBack(real, change, apart),
      tookBack: (change) => session.tookBack(real, change),
      undoLatest: () => session.undoLatest(shown, openBoard()),
      canUndo: () => session.latest(shown, openBoard()) !== undefined,
      redoLatest: () => session.redoLatest(shown, openBoard()),
      canRedo: () => session.latestUndone(shown, openBoard()) !== undefined,
      onChange: session.onChange,
      offering: session.isOffering,
      onOfferGone: session.onOfferGone,
    }),
    [toast, record, session, real, shown, openBoard],
  );
}

/** How many of a library's changes Cmd+Z can reach back through. */
const LIMIT = 100;

/** An undo that takes longer than this says that it is on its way. */
export const LONG_MS = 500;
/** What Undo and Redo answer while one of them says so: they do not queue behind it unseen. */
const NOT_YET = "Try again once this is done";
/** Under a refusal after which Undo passes over the change: the next press is not one more try. */
const GOES_ON = "The next Undo takes back the change before it";

/** What a change says about itself beside its activities. */
export interface About {
  onUndone?: (() => void) | undefined;
  board?: BoardID | undefined;
  /** Made on the board itself: undone there, and nowhere else. */
  gesture?: boolean;
  apart?: Apart | undefined;
}

export interface Change extends About {
  on: CoreClient;
  /** Oldest first; each leaves as it is undone, so trying again sends only the rest. */
  targets: UndoTarget[];
  /** What takes its undo back, oldest first: undoing them does it again. */
  undos: UndoTarget[];
  /** Undone, or on its way: nothing sends it again. */
  undone: boolean;
  /** Counts up with each undo, for the order Redo goes in; 0 for what cannot be done again. */
  undoneAt: number;
  /** What its toast said was done: heard again as it is undone, for who does not see it go. */
  says?: string;
  /** The core refused its undo last time because of what happened to it since. */
  refused?: boolean;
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

const targetsOf = (undoable: Undoable): UndoTarget[] =>
  "kind" in undoable ? [undoable] : undoable.map((id) => ({ kind: "activity", id }));

/** What was done to a change since, which can be taken back: after that it can be undone again. */
const PASSES: ReadonlySet<unknown> = new Set(["changed_since", "depends_on_later"]);

const heard = (done: "Undone" | "Redone", { says }: Change): string =>
  says ? `${done}: ${says}` : done;

/** Why the core refused, after "Could not undo: " or "Could not redo: ". */
const why = (e: unknown, what: "undo" | "redo"): string =>
  e instanceof CoreError && e.code === "NOT_FOUND" ? `nothing is left to ${what}` : refusalText(e);

/**
 * Whether a refused change leaves the log. Kept there, it stands before every earlier change, so one
 * the core will never undo (its record is gone, an item was deleted forever) leaves at once. What
 * happened to it since may pass: Undo tries it once more, and only a second refusal in a row lets
 * Undo reach what came before. A gesture on a board leaves at the first. A full board is no reason:
 * there can be room on it again.
 */
function leavesLog(change: Change, e: unknown): boolean {
  if (!(e instanceof CoreError) || (e.code !== "CONFLICT" && e.code !== "NOT_FOUND")) return false;
  const reason = e.error.details?.reason;
  if (reason === "board_full") return false;
  if (change.gesture || change.refused || !PASSES.has(reason)) return true;
  change.refused = true;
  return false;
}

/** What is on its way in one library. */
interface Busy {
  /** How many undos and redos, the ones that wait for their turn included. */
  count: number;
  /** The toast that says so, once one has taken long. */
  long?: { id: string; title: string };
}

export class UndoSession {
  /** Oldest first. Each change is undone once, from its toast or from the keyboard. */
  private readonly logs = new WeakMap<CoreClient, Change[]>();
  /**
   * Undos of one library run one after another. One that never answers in the samples (they were
   * left while it ran, and their core ended) never holds up one in the person's own.
   */
  private readonly chains = new WeakMap<CoreClient, Promise<void>>();
  private readonly busy = new WeakMap<CoreClient, Busy>();
  private readonly ended = new WeakSet<CoreClient>();
  private readonly listeners = new Set<() => void>();
  private readonly watchers = new Set<() => void>();
  /** The refusal that says what the next Undo takes back, closed once that is no longer so. */
  private goesOn: string | undefined;
  /** How many Undo toasts are showing. */
  private offered = 0;
  private undos = 0;

  constructor(
    private readonly toasts: Toasts,
    private readonly announce: (text: string) => void,
    /** The board that is open, as of the call. */
    private readonly openBoard: () => BoardID | null = () => null,
  ) {}

  /** Null for a change of samples already left: it has no log. */
  record(on: CoreClient, undoable: Undoable, about: About): Change | null {
    const targets = targetsOf(undoable);
    if (targets.length === 0 || this.ended.has(on)) return null;
    return this.log({
      ...about,
      on,
      targets,
      undos: [],
      undone: false,
      undoneAt: 0,
    });
  }

  begin(on: CoreClient, made: Promise<Undoable | undefined>, undoing: Undoing | undefined): void {
    if (this.ended.has(on)) return;
    const change: Change = {
      on,
      targets: [],
      undos: [],
      undone: false,
      undoneAt: 0,
      undoing,
    };
    change.made = made.then(
      (undoable) => void change.targets.push(...targetsOf(undoable ?? [])),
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
    this.outdate();
    this.changed();
    if (log.length > LIMIT) log.splice(0, log.length - LIMIT);
    return change;
  }

  join(on: CoreClient, board: BoardID, activityIds: readonly ActivityID[]): boolean {
    const change = this.logs.get(on)?.findLast((c) => c.board === board && !c.gesture);
    if (!change || change.undone) return false;
    change.targets.push(...targetsOf(activityIds));
    return true;
  }

  joinTo(on: CoreClient, first: ActivityID, activityIds: readonly ActivityID[]): boolean {
    const change = this.known(on, { kind: "activity", id: first });
    if (!change || change.undone) return false;
    change.targets.push(...targetsOf(activityIds));
    return true;
  }

  private known(on: CoreClient, target: UndoTarget): Change | undefined {
    return this.logs
      .get(on)
      ?.findLast((c) => c.targets.some((t) => t.kind === target.kind && t.id === target.id));
  }

  takeBack(on: CoreClient, target: UndoTarget, apart: Apart): void {
    const change = this.known(on, target) ?? this.record(on, target, { apart });
    if (change) this.run(change);
  }

  tookBack(on: CoreClient, target: UndoTarget): void {
    const change = this.known(on, target);
    if (!change || change.undone) return;
    change.undone = true;
    this.withdraw(change);
    this.outdate();
    this.changed();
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
    if (this.notYet(on)) return;
    const change = this.latest(on, board);
    if (change) this.run(change);
  }

  redoLatest(on: CoreClient, board: BoardID | null): void {
    if (this.notYet(on)) return;
    const change = this.latestUndone(on, board);
    if (change) this.redo(change);
  }

  private outdate(): void {
    if (this.goesOn) this.toasts.close(this.goesOn);
    this.goesOn = undefined;
  }

  /** A toast whose button undoes `change`. */
  offer(
    change: Change,
    title: string,
    button: string,
    description?: readonly string[],
    also?: ToastAlso,
  ): void {
    this.offered++;
    change.toastId = this.toasts.add({
      title,
      ...(description ? { description } : {}),
      ...(also ? { data: { also } } : {}),
      actionProps: { children: button, onClick: () => this.run(change) },
      onClose: () => {
        this.offered = Math.max(0, this.offered - 1);
        for (const gone of this.listeners) gone();
      },
    });
  }

  /**
   * The toast that offers `change` goes, and with it those of earlier changes, which it had
   * replaced: one that came back now would answer the undo with what was done before it ("Moved 3
   * items to Trash"). Cmd+Z goes on to them. The earlier ones go first, so that a focus in the
   * toast is given back when that one closes.
   */
  private withdraw(change: Change): void {
    const log = this.logs.get(change.on) ?? [];
    for (const c of [...log.slice(0, Math.max(0, log.indexOf(change))), change]) {
      if (c.toastId) this.toasts.close(c.toastId);
      delete c.toastId;
    }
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

  /** Counts `done` as on its way until it settles, and says so in a toast when it takes long. */
  private follow(on: CoreClient, title: string, done: Promise<void>): void {
    const busy = this.busy.get(on) ?? { count: 0 };
    this.busy.set(on, busy);
    busy.count++;
    const timer = setTimeout(() => {
      if (!this.ended.has(on)) busy.long ??= { id: this.toasts.add({ title, timeout: 0 }), title };
    }, LONG_MS);
    const settled = () => {
      clearTimeout(timer);
      if (--busy.count === 0) this.quiet(on);
    };
    void done.then(settled, settled);
  }

  private quiet(on: CoreClient): void {
    const busy = this.busy.get(on);
    if (busy?.long) this.toasts.close(busy.long.id);
    delete busy?.long;
  }

  /** While one that takes long is on its way, says so again and starts nothing behind it. */
  private notYet(on: CoreClient): boolean {
    const long = this.busy.get(on)?.long;
    if (long) this.toasts.add({ ...long, description: [NOT_YET], timeout: 0 });
    return long !== undefined;
  }

  private run(change: Change): void {
    if (change.undone) return;
    change.undone = true;
    if (!change.undoing) change.undoneAt = ++this.undos;
    this.changed();
    this.withdraw(change);
    this.outdate();
    if (change.apart) {
      void this.runApart(change, change.apart);
      return;
    }
    const before = this.chains.get(change.on) ?? Promise.resolve();
    const sent = async () => {
      await before;
      await change.made;
      await this.send(change.on, change.targets, change.undos);
    };
    const done = (change.undoing?.(sent) ?? sent().then(() => undefined)).then(
      (said) => {
        change.refused = false;
        change.onUndone?.();
        this.announce(said ?? heard("Undone", change));
      },
      (e: unknown) => {
        change.undoneAt = 0;
        const title = `Could not undo: ${why(e, "undo")}`;
        if (leavesLog(change, e)) {
          if (!change.gesture && this.latest(change.on, this.openBoard()))
            this.goesOn = this.toasts.add({ title, description: [GOES_ON] });
          else this.toasts.add({ title });
        } else {
          // Still on the log in its own place: Cmd+Z or the toast sends it again.
          change.undone = false;
          this.offer(change, title, "Try Again");
        }
        this.changed();
      },
    );
    this.chains.set(change.on, done);
    this.follow(change.on, "Undoing…", done);
  }

  private async runApart(change: Change, apart: Apart): Promise<void> {
    apart.onSent();
    try {
      await this.send(change.on, change.targets, change.undos);
      change.refused = false;
      if (!apart.again()) change.undoneAt = 0;
      change.onUndone?.();
      apart.onDone();
    } catch (e) {
      change.undoneAt = 0;
      if (!leavesLog(change, e)) change.undone = false;
      apart.onRefused(e);
    }
    this.changed();
  }

  /** The undo of an undo, after which the change is on the log again in its own place. */
  private redo(change: Change): void {
    const at = change.undoneAt;
    change.undoneAt = 0;
    this.changed();
    const before = this.chains.get(change.on) ?? Promise.resolve();
    const done = before
      .then(() => this.send(change.on, change.undos, change.targets))
      .then(
        () => {
          change.refused = false;
          change.undone = false;
          this.changed();
          this.announce(heard("Redone", change));
        },
        (e: unknown) => {
          if (!leavesLog(change, e)) change.undoneAt = at;
          this.changed();
          this.toasts.add({ title: `Could not redo: ${why(e, "redo")}` });
        },
      );
    this.chains.set(change.on, done);
    this.follow(change.on, "Redoing…", done);
  }

  /** Undoes `from`, the last first; what takes that back goes to `to`. */
  private async send(on: CoreClient, from: UndoTarget[], to: UndoTarget[]): Promise<void> {
    for (let target = from.at(-1); target; target = from.at(-1)) {
      const back = await undo(on, target);
      if (back) to.push(back);
      from.pop();
    }
  }

  /** The library has gone: nothing of it can be undone, and its toasts go. */
  end(on: CoreClient): void {
    this.ended.add(on);
    this.quiet(on);
    for (const change of this.logs.get(on) ?? []) {
      change.undone = true;
      change.undoneAt = 0;
      if (change.toastId) this.toasts.close(change.toastId);
    }
    this.logs.delete(on);
  }
}
