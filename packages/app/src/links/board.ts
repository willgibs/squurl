// Get Picture, as the window knows it from its first frame: which links can be asked for one, and what
// goes on. The visits themselves, and the line that tells of them, come with a part of their own
// (LinksLayer.tsx), which writes here what the cards and an open link show.
import { isPage } from "@squurl/api/page-card";
import type { Item, ItemID } from "@squurl/api/types";
import { httpAddress, linkAddress } from "../shell/address.ts";

/** A link that has no picture and an address to visit for one. */
export const wantsPicture = (item: Item | null | undefined): item is Item =>
  !!item && !isPage(item) && !item.trashedAt && httpAddress(linkAddress(item)) !== undefined;

/** The command, which says how many visits it is. */
export const getWords = (links: number): string =>
  links === 1 ? "Get Picture" : `Get ${links.toLocaleString("en-US")} Pictures`;

/** What a person asked for by one press: on the cards, or on the page of the link that is open. */
export interface Press {
  links: readonly Item[];
  on: "cards" | "page";
}

export interface VisitsNow {
  /** The links whose page is visited, or waits for its turn. */
  waiting: ReadonlySet<ItemID>;
  /** Those of them that were asked for alone, where they are open. */
  alone: ReadonlySet<ItemID>;
  /** Why a link has no picture although it was asked for, in a sentence. */
  why: ReadonlyMap<ItemID, string>;
}

const NOTHING: VisitsNow = { waiting: new Set(), alone: new Set(), why: new Map() };

/** One value and who watches it. */
export class VisitsBoard {
  private now = NOTHING;
  private readonly watchers = new Set<() => void>();
  readonly get = (): VisitsNow => this.now;
  readonly set = (now: VisitsNow): void => {
    this.now = now;
    for (const fn of [...this.watchers]) fn();
  };
  readonly subscribe = (fn: () => void): (() => void) => {
    this.watchers.add(fn);
    return () => this.watchers.delete(fn);
  };
}
