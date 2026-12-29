// Sort while it is open: runs what the person does with the save on the stage, says it, keeps the
// stage on the save that `Sorting` (@squurl/data) names next, and puts every step on the window's
// undo log. It draws nothing: SortPage.tsx, SortBar.tsx and the rail read its view.
import type { Collection, CollectionID, Item, ItemID } from "@squurl/api/types";
import { type CoreClient, newBatchId } from "@squurl/core-client";
import {
  type ActionResult,
  addToCollection,
  changeState,
  createCollection,
  type LibraryStore,
  type NamedCollection,
  removeFromCollection,
  Sorting,
  type SortingSnapshot,
} from "@squurl/data";
import { displayName } from "../collections/names.ts";
import type { MorphHost } from "../grid/morph.ts";
import { spokenLabel } from "../shell/labels.ts";
import type { MediaOf } from "../shell/media.ts";
import { errorText, plural } from "../shell/messages.ts";
import { runWords } from "../shell/source.ts";
import type { Stage, Way } from "../shell/useStage.ts";
import type { UndoLog } from "../shell/useUndoLog.ts";
import { flyTo, type Landing } from "./flight.ts";
import { RUN_HEIGHT } from "./rows.ts";
import { ONE_BY_ONE, SORT_LABEL } from "./words.ts";

/** What stands around the save, in px: the rail and its inset, the stage's sides, the bar's foot. */
const RAIL = 204;
const MARGIN = { side: 16, foot: 88 };
/** With the pictures of a run in small over the bar. */
const RUN_MARGIN = { ...MARGIN, foot: MARGIN.foot + RUN_HEIGHT + 12 };
/**
 * An offer worked out later than this is not put in the bar: the person has read what Return does
 * and may be about to press it. The list still starts with it.
 */
const OFFER_IN_MS = 400;
/** How many of those passed over are remembered: within the 16 KB the Mac keeps for one value. */
const KEPT = 400;

/** The window as Sort needs it, read afresh at each use. */
export interface SortWindow {
  client: CoreClient;
  library: LibraryStore;
  collections: readonly Collection[];
  stage: Pick<Stage, "open" | "show" | "close" | "shown" | "morph">;
  undo: Pick<UndoLog, "begin" | "undoLatest" | "latest">;
  /** The grid behind, where the save on the stage has its card. */
  cards(): MorphHost<ItemID> | null;
  /** The pictures of the runs that lie there taken apart. */
  apart(): Iterable<ItemID>;
  mediaOf: MediaOf;
  railHidden: boolean;
  /** The Inspector's room at the right, while it is asked for. */
  right: number;
  /** Says a change the core refused. */
  notice(text: string): void;
  announce(text: string): void;
  /** Keeps what was passed over, to come last the next time. */
  keep(passed: readonly ItemID[]): void;
  /** Sort is over, whatever ended it. */
  onClosed(): void;
}

export interface SortView extends Omit<SortingSnapshot, "ahead"> {
  /** The collection Return adds to: the bar names it. */
  offer: NamedCollection | null;
  /** What the last step did, while it can be undone. */
  last: string | null;
  /** The bar's field: to find a collection, or to name a new one. */
  field: "find" | "name" | null;
}

interface Step {
  said: string;
}

export class SortSession {
  /** How the stage steps while Sort has it: every save comes from here, none from the grid. */
  readonly way: Way;
  private readonly sorting: Sorting;
  private readonly steps: Step[] = [];
  private field: SortView["field"] = null;
  /** When the save on the stage came, and whether what is offered for it was known in time. */
  private came = { id: null as ItemID | null, at: 0, late: false };
  /** The stage is being emptied at the end, which is not leaving Sort. */
  private emptying = false;
  /** The grid's card takes part in the first flight and the last, never in a step. */
  private atCard = true;
  private over = false;
  private readonly since: unknown;
  private view: SortView;
  private readonly listeners = new Set<() => void>();
  private readonly off: () => void;
  /** Held so the browser keeps the next pictures decoded. */
  private next: HTMLImageElement[] = [];
  /** What the last words said were about, for the offer that comes a moment after them. */
  private said: string | undefined;

  constructor(
    private readonly win: () => SortWindow,
    later: readonly ItemID[],
  ) {
    const { library, undo } = win();
    this.since = undo.latest();
    this.sorting = new Sorting(library);
    this.way = {
      step: () => null,
      has: () => true,
      record: (id) => this.recordOf(id),
      frame: () => {
        const { railHidden, right } = this.win();
        const many = (this.sorting.getSnapshot().current?.ids.length ?? 1) > 1;
        return { left: railHidden ? 0 : RAIL, right, margin: many ? RUN_MARGIN : MARGIN };
      },
      cards: () => {
        const cards = this.win().cards();
        if (this.atCard) return cards;
        // The card the first save flew from shows again: the save goes elsewhere now.
        cards?.setHidden(null);
        return null;
      },
      closed: () => {
        if (!this.emptying) this.end();
      },
    };
    this.view = this.build();
    this.off = this.sorting.subscribe(() => this.follow());
    this.sorting.start({ later, apart: win().apart() });
  }

  // useSyncExternalStore
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): SortView => this.view;

  // ------------------------------------------------------------------ steps

  /** What Return does, as the bar says it. */
  enter(): void {
    const save = this.save();
    if (!save) return;
    const { offer } = this.view;
    if (save.place !== "inbox") this.pass();
    else if (offer) this.add(offer.id);
    else this.choose();
  }

  /** Adds the save there and goes on; with `stay` it stays, and a second time takes it out. */
  add(id: CollectionID, stay = false): void {
    const save = this.save();
    const c = this.win().collections.find((x) => x.id === id);
    if (!save || !c || !(save.place === "inbox" || save.place === "filed")) return;
    const { client } = this.win();
    const inIt = save.collections.includes(id);
    const add = (items: readonly ItemID[]) => addToCollection(client, id, items);
    const many = manyOf(save);
    if (stay) {
      const change = inIt
        ? (items: readonly ItemID[]) => removeFromCollection(client, id, items)
        : add;
      const said = `${inIt ? `Removed ${many}from` : `Added ${many}to`} ${displayName(c)}`;
      this.step(said, () => this.sorting.stay(id, !inIt, change));
    } else if (inIt) this.pass();
    else {
      this.step(`Added ${many}to ${displayName(c)}`, () =>
        this.fly({ collection: id }, () => this.sorting.settle(id, add)),
      );
    }
  }

  /** Makes a collection and adds the save to it. The stage does not wait for the core. */
  create(name: string): void {
    const save = this.save();
    if (!save) return;
    const { client } = this.win();
    const change = async (items: readonly ItemID[]): Promise<ActionResult> => {
      const batchId = newBatchId();
      const { collection } = await createCollection(client, { name }, batchId);
      const r = await addToCollection(client, collection.id, items, batchId);
      return { ...r, undo: { kind: "batch", id: batchId } };
    };
    this.step(`Added ${manyOf(save)}to ${displayName({ name })}`, () =>
      this.fly("new", () => this.sorting.settle(null, change)),
    );
  }

  trash(): void {
    const save = this.save();
    if (!save || !(save.place === "inbox" || save.place === "filed")) return;
    const { client } = this.win();
    this.step(`Moved ${manyOf(save)}to Trash`, () =>
      this.fly("trash", () =>
        this.sorting.settle(null, (items) => changeState(client, "trash", items)),
      ),
    );
  }

  /** The pictures of the run on the stage come one by one, the first of them now. */
  takeApart(): void {
    const save = this.save();
    if (!save || save.ids.length < 2 || save.place !== "inbox") return;
    this.field = null;
    this.sorting.takeApart();
    this.say(ONE_BY_ONE);
  }

  /** On to the next: a save still in the Inbox is passed over and stays there. */
  pass(): void {
    if (!this.save()) return;
    this.field = null;
    this.sorting.next();
    this.say();
  }

  back(): void {
    this.field = null;
    this.sorting.back();
    this.say();
  }

  /** "Sort the Rest": those passed over come again. */
  again(): void {
    this.sorting.again();
  }

  /** Undoes the latest change made since Sort opened; what was done before it is out of sight. */
  undo(): void {
    const { undo } = this.win();
    // A step is there from its key press on; the log may still wait for its code.
    if (this.steps.length > 0 || undo.latest() !== this.since) undo.undoLatest();
  }

  /** Opens the bar's field: to find a collection, or with none yet to name the first. */
  choose(as: "find" | "name" = "find"): void {
    const save = this.save();
    if (!save || !(save.place === "inbox" || save.place === "filed")) return;
    this.field = this.win().collections.length === 0 ? "name" : as;
    this.emit();
  }

  /** The bar's field is left; `which`, as another may have come in its place. */
  closeField(which: "find" | "name"): void {
    if (this.field !== which) return;
    this.field = null;
    this.emit();
  }

  /** Leaves: the save on the stage goes back to its card in the Inbox. */
  leave(): void {
    if (this.over) return;
    this.atCard = true;
    if (this.win().stage.shown()) this.win().stage.close();
    else this.end();
  }

  /** Ends without a word to the window: it has gone, or shows another library. */
  dispose(): void {
    this.over = true;
    this.off();
    this.sorting.dispose();
    this.listeners.clear();
  }

  private end(): void {
    if (this.over) return;
    this.dispose();
    this.win().onClosed();
  }

  /** The save a key acts on: the one named next, and only once it is what the person sees. */
  private save() {
    const { current } = this.sorting.getSnapshot();
    return current && !this.over && this.win().stage.shown() === current.id ? current : null;
  }

  /** The picture leaves for its row before the stage changes under it. */
  private fly<T>(to: Landing, change: () => Promise<T>): Promise<T> {
    flyTo(to, this.win().stage.morph.current?.image ?? null);
    return change();
  }

  /** Runs a change, on the undo log from the key press on and not only once the core has it. */
  private step(said: string, run: () => Promise<ActionResult | undefined>): void {
    const ids = this.save()?.ids;
    if (!ids) return;
    const step: Step = { said };
    this.field = null;
    const change = run();
    this.steps.push(step);
    const drop = () => {
      const at = this.steps.indexOf(step);
      if (at >= 0) this.steps.splice(at, 1);
      this.emit();
    };
    this.win().undo.begin(
      change.then((r) => r?.undo),
      async (undo) => {
        drop();
        if (this.over) return void (await undo());
        await this.sorting.undo(ids, undo);
        return this.words("Undone");
      },
    );
    change.catch((error: unknown) => {
      drop();
      this.win().notice(`${refused(said)}: ${errorText(error)}`);
    });
    this.emit();
    this.say(said);
  }

  // ------------------------------------------------------------- the stage

  /** Keeps the stage on the save that is named: at once, so the next key finds it there. */
  private follow(): void {
    if (this.over) return;
    const { stage, mediaOf, keep } = this.win();
    const { current, finished, ahead, kept } = this.sorting.getSnapshot();
    if (current && stage.shown() !== current.id) {
      if (stage.shown()) {
        this.atCard = false;
        stage.show(current.id, current.item ?? undefined);
      } else stage.open(current.id, { way: this.way });
    } else if (finished && stage.shown()) {
      this.emptying = true;
      stage.close();
      this.emptying = false;
    }
    if (stage.shown()) this.atCard = false;
    if (current && this.came.id !== current.id) {
      const first = this.came.id === null;
      this.came = { id: current.id, at: Date.now(), late: false };
      this.field = null;
      if (first) this.say(SORT_LABEL);
    } else if (current && !this.view.current?.settled && current.settled) {
      this.came.late = Date.now() - this.came.at > OFFER_IN_MS;
      if (!this.came.late) this.say(this.said);
    }
    this.next = ahead.flatMap((item) => {
      const src = mediaOf(item, "focus") ?? mediaOf(item, "card");
      if (!src) return [];
      const held = this.next.find((i) => i.getAttribute("src") === src);
      if (held) return [held];
      const image = new Image();
      image.src = src;
      return [image];
    });
    keep(kept.slice(-KEPT));
    this.emit();
  }

  private recordOf(id: ItemID): Item | undefined {
    const { current, ahead } = this.sorting.getSnapshot();
    if (current?.id === id) return current.item ?? undefined;
    return ahead.find((i) => i.id === id);
  }

  // ------------------------------------------------------------- the view

  private emit(): void {
    this.view = this.build();
    for (const fn of [...this.listeners]) fn();
  }

  private build(): SortView {
    const { ahead, ...now } = this.sorting.getSnapshot();
    const { current } = now;
    return {
      ...now,
      offer: this.came.late && this.came.id === current?.id ? null : (current?.offer ?? null),
      last: this.steps.at(-1)?.said ?? null,
      field: this.field,
    };
  }

  /** What a step did, then what is on the stage now and what Return would do with it. */
  private words(done?: string): string {
    const { current, finished, left, passed, offer } = this.build();
    const said = done ? [done] : [];
    if (finished) said.push(endWords(left ?? passed.length));
    else if (current?.item) {
      const { ids, app } = current;
      said.push(ids.length > 1 ? runWords(ids.length, app) : spokenLabel(current.item));
      if (left !== null && this.view.leftText !== "Inbox") said.push(this.view.leftText);
      if (offer)
        said.push(`Return adds ${ids.length > 1 ? "them" : "it"} to ${displayName(offer)}`);
    }
    return said.map((s) => `${s}.`).join(" ");
  }

  private say(done?: string): void {
    this.said = done;
    this.win().announce(this.words(done));
  }
}

/** "9 " where a step takes a whole run, for the words that say what it did. */
const manyOf = ({ ids }: { ids: readonly ItemID[] }): string =>
  ids.length > 1 ? `${ids.length.toLocaleString("en-US")} ` : "";

/** The heading at the end: what is left in the Inbox, all of it passed over. */
export function endWords(left: number): string {
  if (left === 0) return "The Inbox is empty";
  return `${plural(left, "item")} ${left === 1 ? "is" : "are"} still in the Inbox`;
}

/** "Added to Posters" as what could not be done. */
function refused(said: string): string {
  return `Could not ${said
    .replace(/^Added/, "add")
    .replace(/^Removed/, "remove")
    .replace(/^Moved/, "move")}`;
}
