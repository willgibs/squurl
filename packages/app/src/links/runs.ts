// The visits a person asked for, as the window runs them. The core sets the pace and keeps every rule
// of a visit; what is held back here only keeps the way to the core free for everything else the
// window asks: a call that waits for its turn there takes one of the places on that way.
import { VISITS_AT_ONCE } from "@squurl/api/limits";
import type { BatchID, ItemID } from "@squurl/api/types";
import { type CoreClient, CoreError, newBatchId } from "@squurl/core-client";
import { siteOf } from "../shell/address.ts";
import { itemLabel } from "../shell/labels.ts";
import type { Press, VisitsBoard } from "./board.ts";
import { type Tally, type Visited, whyNone } from "./words.ts";

interface Link {
  id: ItemID;
  url: string;
  name: string;
  site: string;
}

/** One press, or several on the cards while the first still goes: one batch, so one Stop and one Undo. */
export interface Run {
  readonly batch: BatchID;
  readonly on: Press["on"];
  readonly links: Link[];
  readonly left: Link[];
  readonly visiting: Set<Link>;
  readonly came: Map<Link, Visited>;
  stopped: boolean;
  undone: boolean;
}

export interface RunHooks {
  /** All of it is through, or stopped. */
  onEnded(run: Run, tally: Tally): void;
}

/** A link in one of the two lists, as the line's list names it: its name, and why or whose it is. */
export interface Named {
  id: ItemID;
  name: string;
  beside: string;
}

const goes = (run: Run): boolean => run.visiting.size > 0 || (!run.stopped && run.left.length > 0);

export function tallyOf(run: Run): Tally {
  const came = [...run.came.values()];
  const count = (test: (v: Visited) => boolean) => came.filter(test).length;
  const only = run.links.length === 1 ? run.links[0] : undefined;
  const one = only && run.came.get(only);
  return {
    total: run.links.length,
    done: count((v) => v.outcome !== "stopped"),
    pictures: count((v) => v.outcome === "added"),
    titles: count((v) => v.titled),
    none: count((v) => v.outcome === "none"),
    failed: count((v) => isFailure(v)),
    stopped: run.stopped,
    going: goes(run),
    undone: run.undone,
    why: one && only ? whyNone(one, only.url)?.sentence : undefined,
  };
}

const isFailure = ({ outcome }: Visited): boolean =>
  outcome === "failed" || outcome === "unusable" || outcome === "refused";

/** The pages behind one of the line's two numbers. */
export function named(run: Run, group: "there" | "failed"): Named[] {
  return run.links.flatMap((link) => {
    const v = run.came.get(link);
    if (!v || (group === "there" ? v.outcome !== "none" : !isFailure(v))) return [];
    return [{ id: link.id, name: link.name, beside: whyNone(v, link.url)?.short ?? "" }];
  });
}

export class LinkRuns {
  private readonly runs = new Set<Run>();
  /** The run on the cards that the line tells of. */
  private told: { run: Run; tally: Tally } | null = null;
  private readonly why = new Map<ItemID, string>();
  private readonly watchers = new Set<() => void>();

  constructor(
    private readonly client: CoreClient,
    private readonly board: VisitsBoard,
    private readonly hooks: RunHooks,
  ) {}

  readonly get = () => this.told;
  readonly subscribe = (fn: () => void): (() => void) => {
    this.watchers.add(fn);
    return () => this.watchers.delete(fn);
  };

  press(p: Press): void {
    const { waiting } = this.board.get();
    const links = p.links.flatMap((item): Link[] => {
      const url = item.url;
      if (!url || waiting.has(item.id)) return [];
      return [{ id: item.id, url, name: itemLabel(item), site: siteOf(url) }];
    });
    if (links.length === 0) return;
    for (const { id } of links) this.why.delete(id);
    const joined = p.on === "cards" ? this.onCards() : undefined;
    const run: Run = joined ?? {
      batch: newBatchId(),
      on: p.on,
      links: [],
      left: [],
      visiting: new Set(),
      came: new Map(),
      stopped: false,
      undone: false,
    };
    run.links.push(...links);
    run.left.push(...links);
    this.runs.add(run);
    if (run.on === "cards") this.told = { run, tally: tallyOf(run) };
    this.go(run);
  }

  private onCards(): Run | undefined {
    return [...this.runs].find((r) => r.on === "cards" && !r.stopped);
  }

  /** Ends a run: nothing more is begun, and what is under way is cut off. */
  stop(run: Run): void {
    if (run.stopped || !this.runs.has(run)) return;
    run.stopped = true;
    if (run.visiting.size > 0)
      // Where this cannot be said the visits come to their own end, which is not far.
      void this.client.call("items.stopPictures", { batchId: run.batch }).catch(() => {});
    this.settle(run);
  }

  /** Ends the visit of a link that was asked for where it is open. */
  stopOne(id: ItemID): void {
    for (const run of this.runs)
      if (run.on === "page" && run.links.some((l) => l.id === id)) this.stop(run);
  }

  /** Ends them all. */
  stopAll(): void {
    for (const run of [...this.runs]) this.stop(run);
  }

  /** The line has been read. */
  dismiss(): void {
    if (this.told && goes(this.told.run)) return;
    this.told = null;
    this.draw();
  }

  /** The undo of a run took it back: the line that offered it goes. */
  undone(run: Run): void {
    run.undone = true;
    if (this.told?.run === run) this.dismiss();
  }

  /** Begins what there is room for: a few at once, and one to a site. */
  private go(run: Run): void {
    while (!run.stopped && run.visiting.size < VISITS_AT_ONCE) {
      const sites = new Set([...run.visiting].map((l) => l.site));
      const at = run.left.findIndex((l) => !sites.has(l.site));
      const [link] = at < 0 ? [] : run.left.splice(at, 1);
      if (!link) break;
      run.visiting.add(link);
      void this.visit(run, link);
    }
    this.settle(run);
  }

  private async visit(run: Run, link: Link): Promise<void> {
    let came: Visited;
    try {
      const { picture, titled, error } = await this.client.call(
        "items.fetchPicture",
        { id: link.id },
        { batchId: run.batch },
      );
      came = { outcome: picture, titled, error };
    } catch (e) {
      const error = e instanceof CoreError ? e.error : undefined;
      // Deleted forever meanwhile: there is no link left to say anything of.
      came = { outcome: error?.code === "NOT_FOUND" ? "kept" : "refused", titled: false, error };
    }
    run.visiting.delete(link);
    run.came.set(link, came);
    const why = whyNone(came, link.url);
    if (why) this.why.set(link.id, why.sentence);
    this.go(run);
  }

  private settle(run: Run): void {
    const tally = tallyOf(run);
    if (this.told?.run === run) this.told = { run, tally };
    if (!tally.going && this.runs.delete(run)) this.hooks.onEnded(run, tally);
    this.draw();
  }

  private draw(): void {
    const waiting = new Set<ItemID>();
    const alone = new Set<ItemID>();
    for (const run of this.runs) {
      for (const { id } of [...run.visiting, ...(run.stopped ? [] : run.left)]) {
        waiting.add(id);
        if (run.on === "page") alone.add(id);
      }
    }
    this.board.set({ waiting, alone, why: new Map(this.why) });
    for (const fn of [...this.watchers]) fn();
  }
}
