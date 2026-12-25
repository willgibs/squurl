// Folders on their way in, as this window follows them: what the core says of each move, the one the
// panel asks about, the one that waits its turn, and what the line at the window's foot shows. The
// core does the work and keeps the moves; closing the window, or asking it again, changes nothing.
import type { Move, MoveID } from "@squurl/api/types";
import { type CoreClient, CoreError } from "@squurl/core-client";
import { errorText, refusalText } from "../shell/messages.ts";
import type { Given } from "../shell/useIntake.tsx";
import type { Apart } from "../shell/useUndoLog.ts";
import {
  COLORS_FROM,
  type Colors,
  goesInParts,
  type InTheWay,
  lineWords,
  type PanelWords,
  partlyBack,
  refusedWords,
  type Showing,
} from "./words.ts";

/** Counting that is quicker than this says nothing of itself. */
export const LOOK_QUIET_MS = 300;
/** How long the line stays with news that asks for nothing. */
export const PASS_MS = 10_000;
/** How soon a start that the core refused, as it was at another move, is asked for again. */
const AGAIN_MS = 1000;

export interface MovesSnap {
  /** What the panel asks, or why there is nothing to ask. */
  panel: { move: Move } | { refused: PanelWords } | null;
  /** The move that comes in, or goes, meanwhile: the one in the panel would follow it. */
  running: Move | null;
  line: Showing | null;
  /** How the pictures' colors stand, for the end of a move. */
  colors: Colors;
}

export interface MovesHooks {
  /** A move is heard of for the first time, or is in another state. */
  onHeard?(move: Move): void;
  /** A move ended with something in the library: it can be taken back. */
  onEnded(move: Move): void;
  /** The name of what stands in the way of taking a move back; empty when it cannot be read. */
  nameOf(what: Omit<InTheWay, "name">): Promise<string>;
  /** Something could not be done, in one sentence. */
  onFailed(title: string): void;
  after(ms: number, run: () => void): () => void;
}

const reasonOf = (e: unknown): unknown =>
  e instanceof CoreError ? e.error.details?.reason : undefined;

export class MovesStore {
  private readonly moves = new Map<MoveID, Move>();
  /** Those this window asked for. The command line's are not asked about here. */
  private readonly mine = new Set<MoveID>();
  /** Those whose counting has taken long enough to be said. */
  private readonly slow = new Set<MoveID>();
  private asking: MoveID | null = null;
  private refused: PanelWords | null = null;
  /** Answered with Bring In while another was coming in. */
  private next: MoveID | null = null;
  /** The Eagle libraries whose stars are to be kept as tags. */
  private readonly stars = new Set<MoveID>();
  /** The move whose end, colors or undo the line tells. */
  private told: Showing | null = null;
  /** Its end was read, and its colors were not ready yet: they are said once. */
  private owed: Move | null = null;
  private pending: number | null = null;
  private readonly listeners = new Set<() => void>();
  private snap: MovesSnap = { panel: null, running: null, line: null, colors: "none" };
  private stops: (() => void)[] = [];

  constructor(
    private readonly client: CoreClient,
    private readonly hooks: MovesHooks,
  ) {}

  /** Follows the core until the returned function is called. */
  follow(): () => void {
    this.stops = [
      this.client.subscribe((e) => {
        if (e.event === "move.changed") this.changed(e.moveId, e.move);
      }),
      this.client.onReconnect?.(() => void this.read()) ?? (() => {}),
    ];
    void this.read();
    return () => {
      for (const stop of this.stops) stop();
      this.stops = [];
    };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  get = (): MovesSnap => this.snap;

  private async read(): Promise<void> {
    const { moves } = await this.client
      .call("moves.list", {})
      .catch(() => ({ moves: [] as Move[] }));
    const there = new Set(moves.map((m) => m.id));
    for (const id of this.moves.keys()) if (!there.has(id)) this.changed(id, undefined);
    // The newest last, as they would have been heard.
    for (const move of moves.reverse()) this.changed(move.id, move);
  }

  // ---------------------------------------------------------------- the panel

  /** Has the folders counted, and then asks about them. */
  async look({ paths, into }: Given): Promise<void> {
    if (this.next) {
      // Counting another would put the one that waits away.
      this.hooks.onFailed("Another folder comes in next. Try again once it has begun");
      return;
    }
    try {
      const { move } = await this.client.call("moves.look", {
        paths: [...paths],
        ...(into ? { into } : {}),
      });
      this.mine.add(move.id);
      this.hooks.after(LOOK_QUIET_MS, () => {
        this.slow.add(move.id);
        this.draw();
      });
      // What was heard of it before this answer is newer. A small folder can be counted by then, and
      // nobody knew yet that it was asked for here.
      const heard = this.moves.get(move.id);
      if (heard?.state === "ready" && !this.next) this.asking = move.id;
      this.changed(move.id, heard ?? move);
    } catch (e) {
      this.refused = refusedWords(reasonOf(e), paths);
      if (!this.refused) this.hooks.onFailed(`Could not look through the folder: ${errorText(e)}`);
      this.draw();
    }
  }

  /** Bring In: at once, or after the one that is coming in. */
  bringIn({ starsAsTags = false } = {}): void {
    const id = this.asking;
    this.asking = null;
    if (!id) return;
    if (starsAsTags) this.stars.add(id);
    this.beginNext(id);
  }

  /** Begins `id`, or keeps it until the core is through with the move it is at. */
  private beginNext(id: MoveID | null = this.next): void {
    this.next = id;
    if (id && !this.busy()) {
      this.next = null;
      void this.begin(id);
    }
    this.draw();
  }

  /** The panel is put away without bringing anything in. */
  dismiss(): void {
    const id = this.asking;
    this.asking = null;
    this.refused = null;
    if (id) this.putAway(id);
    this.draw();
  }

  private async begin(id: MoveID): Promise<void> {
    this.told = null;
    this.owed = null;
    this.draw();
    try {
      const starsAsTags = this.stars.has(id);
      const { move } = await this.client.call("moves.start", {
        id,
        ...(starsAsTags ? { starsAsTags } : {}),
      });
      this.stars.delete(id);
      const known = this.moves.get(id);
      if (known?.state !== "moving" && known?.state !== "ended") this.changed(id, move);
    } catch (e) {
      if (reasonOf(e) === "move_running" && !this.next) {
        // Another client has one looked through before it goes, which no state says yet.
        this.next = id;
        this.draw();
        this.hooks.after(AGAIN_MS, () => this.beginNext());
        return;
      }
      const gone = reasonOf(e) === "folder_gone";
      this.hooks.onFailed(
        gone
          ? `The ${this.moves.get(id)?.from === "eagle" ? "Eagle library" : "folder"} is not there. Connect its disk, then try again`
          : `Could not bring it in: ${errorText(e)}`,
      );
      void this.read();
    }
  }

  // ----------------------------------------------------------------- the line

  /** Cancel, Stop and Close: ends what goes on, or puts it away. */
  stop(id: MoveID): void {
    if (this.moves.get(id)?.state === "moving") {
      void this.client.call("moves.stop", { id }).catch((e: unknown) => {
        this.hooks.onFailed(`Could not stop: ${errorText(e)}`);
      });
    } else this.close(id);
  }

  goOn(id: MoveID): void {
    void this.begin(id);
  }

  /** The line has been read, and goes by itself. The colors are owed when they were not ready. */
  passed(): void {
    const { told } = this;
    if (!told) return;
    if (told.is === "ended" && this.colors(told.move) === "reading") {
      this.told = null;
      this.owed = told.move;
      this.draw();
    } else this.close(told.move.id);
  }

  private close(id: MoveID): void {
    this.told = null;
    this.owed = null;
    this.putAway(id);
    this.draw();
  }

  /**
   * The move is being taken back, wherever that was asked for: the line says so before the core has
   * looked it through. How far it is, and its end, come with the move itself.
   */
  readonly undoing = (move: Move): Apart => ({
    onSent: () => {
      this.owed = null;
      this.told = { is: "taking_back", move: { ...move, state: "taking_back" } };
      this.draw();
    },
    onDone: () => {
      // The core tells of its end only while it lists the move, which it does not once the line has gone.
      if (this.told?.is !== "taking_back" || this.told.move.id !== move.id) return;
      this.told = { is: "taken_back", move: { ...move, state: "ended", end: "taken_back" } };
      this.beginNext();
    },
    onRefused: (e) => void this.refusedBack(move, e),
    again: () => !goesInParts(move),
  });

  private async refusedBack(move: Move, e: unknown): Promise<void> {
    const reason = reasonOf(e);
    if (reason !== "changed_since" && reason !== "depends_on_later") {
      const known = this.moves.get(move.id);
      // Begun, and not through: the move itself says how it stands, or goes on at the next start.
      if (reason === "taking_back" || known?.state === "taking_back") return;
      if (known && partlyBack(known)) return;
      this.told = null;
      this.hooks.onFailed(`Could not undo: ${refusalText(e)}`);
      this.beginNext();
      return;
    }
    const details = (e instanceof CoreError && e.error.details) || {};
    const found = (["item", "collection", "board"] as const).find((k) => details[`${k}Id`]);
    const what = found && { kind: found, id: String(details[`${found}Id`]) };
    const name = what ? await this.hooks.nameOf(what).catch(() => "") : "";
    // Something newer may be told by now.
    if (this.told?.is !== "taking_back" || this.told.move.id !== move.id) return;
    this.told = { is: "stays", move, because: what ? { ...what, name } : null };
    // The line is the next one's from here on.
    if (this.next) this.hooks.onFailed(lineWords(this.told).title.replace(/\.$/, ""));
    this.beginNext();
  }

  /** How many of the library's pictures wait for their colors to be read. */
  setPending(pending: number | null): void {
    if (pending === this.pending) return;
    this.pending = pending;
    if (this.owed && this.colors(this.owed) === "ready" && !this.busy()) {
      this.told = { is: "colors", move: this.owed };
      this.owed = null;
    }
    this.draw();
  }

  private colors({ progress }: Move): Colors {
    if (progress.added < COLORS_FROM) return "none";
    // Nine in ten are enough to go and see.
    return this.pending !== null && this.pending <= progress.added / 10 ? "ready" : "reading";
  }

  // ------------------------------------------------------------ what the core says

  /** The one that comes in or goes: the core has one at a time. */
  private running(): Move | null {
    for (const move of this.moves.values())
      if (move.state === "moving" || move.state === "taking_back") return move;
    return null;
  }

  /** The same, and the one whose undo was asked for here: it is looked through before it goes. */
  private busy(): Move | null {
    return this.running() ?? (this.told?.is === "taking_back" ? this.told.move : null);
  }

  private putAway(id: MoveID): void {
    void this.client.call("moves.stop", { id }).catch(() => {});
  }

  private changed(id: MoveID, move: Move | undefined): void {
    const before = this.moves.get(id);
    if (!move) {
      this.moves.delete(id);
      this.stars.delete(id);
      if (this.asking === id) this.asking = null;
      if (this.next === id) this.next = null;
      // Its undo was undone: what the line says of it is no longer so.
      if (this.told?.is === "taken_back" && this.told.move.id === id) this.told = null;
      this.draw();
      return;
    }
    this.moves.set(id, move);
    if (before?.state !== move.state) this.hooks.onHeard?.(move);
    if (move.state === "ready" && this.mine.has(id) && before?.state !== "ready" && !this.next)
      this.asking = id;
    if (move.state === "moving" || move.state === "taking_back") {
      this.told = null;
      this.owed = null;
    }
    if (move.state === "cut_short") this.told = { is: "cut_short", move };
    // One that had ended before this window opened was told then; one that is half gone is said again.
    if (move.state === "ended" && (before ? before.end !== move.end : partlyBack(move)))
      this.ended(move);
    this.draw();
  }

  private ended(move: Move): void {
    const back = move.end === "taken_back";
    const partly = partlyBack(move);
    if (!back && !partly && move.progress.added + move.progress.there > 0) this.hooks.onEnded(move);
    this.owed = null;
    this.told = { is: back ? "taken_back" : partly ? "partly_back" : "ended", move };
    if (!this.next) return;
    // What filled the disk would fill it again.
    if (move.end === "no_room" || move.end === "failed") {
      this.putAway(this.next);
      this.next = null;
    } else this.beginNext();
  }

  private draw(): void {
    const running = this.running();
    const busy = this.busy();
    const asked = this.asking && this.moves.get(this.asking);
    const looking = [...this.moves.values()].find(
      (m) => m.state === "looking" && this.mine.has(m.id) && this.slow.has(m.id),
    );
    const line: Showing | null = looking
      ? { is: "looking", move: looking }
      : running
        ? { is: running.state === "moving" ? "moving" : "taking_back", move: running }
        : this.told;
    this.snap = {
      panel: this.refused ? { refused: this.refused } : asked ? { move: asked } : null,
      running: busy,
      line,
      colors: line?.is === "ended" ? this.colors(line.move) : "none",
    };
    for (const l of this.listeners) l();
  }
}
