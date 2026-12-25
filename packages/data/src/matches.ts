// Why a search's results matched (round 11, board 3, w8): `items.matches` for the cards on screen.
// A card whose match came only from the text read in its picture, from a PDF's own pages or from what
// somebody said of a part of its picture (a detail) carries a caption quoting it, and so does one
// found by its description, under the pointer. A new title or tag can be a better reason, or an old
// one gone: after a change the cards it touched are asked about again.
import type {
  ChangeEntity,
  DescriptionOrigin,
  DetailID,
  ItemID,
  ItemMatch,
} from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { Calm } from "./calm.ts";
import type { ItemChange } from "./library.ts";
import { type Clock, systemClock } from "./reading.ts";
import { Retry } from "./retry.ts";

/** The most ids one `items.matches` call takes. */
export const MATCHES_MAX_IDS = 200;
/** What holds the words an item is found by. */
const WORDS: ReadonlySet<ChangeEntity> = new Set([
  "item",
  "item_tag",
  "item_text",
  "item_detail",
  "item_description",
  "tag",
]);

/**
 * The snippet of a match found ONLY in the picture's text, or null. "Only" means `fields` names
 * `imageText` and nothing else: any other field, one this interface does not know included,
 * stops the caption.
 */
export function pictureTextOnly(
  match: Pick<ItemMatch, "fields" | "imageTextSnippet">,
): string | null {
  const fields: readonly string[] = match.fields;
  if (fields.length === 0 || fields.some((f) => f !== "imageText")) return null;
  return match.imageTextSnippet ?? null;
}

/** What a card found by words that do not show on it quotes. */
export interface FoundWords {
  readonly snippet: string;
  /** For the words on a PDF's page: the page to open it at. */
  readonly page?: number | undefined;
  /** For the words of a detail: which one. */
  readonly detail?: DetailID | undefined;
  /** For the words of its description: whose they are. */
  readonly describedBy?: DescriptionOrigin | undefined;
}

/** What stands in a picture, and what somebody said of a part of it: nothing a card shows. */
const UNSEEN: ReadonlySet<string> = new Set(["detail", "pageText", "imageText"]);

/**
 * What explains a match that nothing on the card does. A detail's words come first: a person or an
 * agent chose them for this picture. Then those of a PDF's pages, which name the page, and which a
 * first page's picture says too. The description says what can be seen, so it explains a match only
 * where nothing else does, but for a word for what the picture shows (`label`), which has no words
 * to quote.
 */
export function foundWords(
  match: Pick<ItemMatch, "fields" | "imageTextSnippet" | "page" | "detail" | "description">,
): FoundWords | null {
  const { page, detail, description } = match;
  const fields = match.fields.filter((f) => f !== "description");
  if (description && fields.every((f) => f === "label")) {
    return { snippet: description.snippet, describedBy: description.origin };
  }
  if (!fields.every((f) => UNSEEN.has(f))) return null;
  if (detail) return { snippet: detail.snippet, detail: detail.id };
  if (page && !fields.includes("detail")) return page;
  const snippet = pictureTextOnly({ ...match, fields });
  return snippet === null ? null : { snippet };
}

/**
 * The snippets of the cards on screen for one search's words. `setText` when the words change;
 * `want` with the ids on screen (asked once each, in groups of at most 200); `follow` with every
 * change to items. A caption stands until the answer that takes it away. An answer for words that
 * have changed since is dropped, and one to an older question. `getSnapshot` changes identity on
 * every new answer.
 */
export class PictureTextMatches {
  private text = "";
  /** The ids asked about, each with the number of its last question. */
  private asked = new Map<ItemID, number>();
  private questions = 0;
  private onScreen: readonly ItemID[] = [];
  /** When the cards on screen are asked about again: after a change, and after a refusal. */
  private readonly calm: Calm;
  private readonly retry: Retry;
  private snippets = new Map<ItemID, FoundWords>();
  private snap: ReadonlyMap<ItemID, FoundWords> = this.snippets;
  private readonly listeners = new Set<() => void>();
  private disposed = false;

  constructor(
    readonly client: CoreClient,
    clock: Clock = systemClock,
  ) {
    const again = () => this.want(this.onScreen);
    this.calm = new Calm(clock, again);
    this.retry = new Retry(clock, again);
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  /** The words for each id whose match nothing on its card explains. */
  getSnapshot = (): ReadonlyMap<ItemID, FoundWords> => this.snap;

  private changed(): void {
    if (this.disposed) return;
    this.snap = new Map(this.snippets);
    for (const l of this.listeners) l();
  }

  /** The search's words, as `filter.text` carries them; "" asks nothing. */
  setText(text: string): void {
    if (text === this.text) return;
    this.text = text;
    this.asked = new Map();
    const had = this.snippets.size > 0;
    this.snippets = new Map();
    if (had) this.changed();
  }

  /** The ids on screen: those not yet asked for these words are asked now. */
  want(ids: readonly ItemID[]): void {
    const text = this.text;
    this.onScreen = ids;
    if (text === "" || this.disposed) return;
    const fresh = [...new Set(ids)].filter((id) => !this.asked.has(id));
    const question = ++this.questions;
    for (const id of fresh) this.asked.set(id, question);
    for (let i = 0; i < fresh.length; i += MATCHES_MAX_IDS) {
      void this.ask(text, fresh.slice(i, i + MATCHES_MAX_IDS), question);
    }
  }

  /** Items changed: why those among them were found is asked again, once they are on screen. */
  follow(c: Pick<ItemChange, "itemIds" | "truncated" | "entities" | "atOnce">): void {
    if (this.asked.size === 0 || !c.entities.some((e) => WORDS.has(e))) return;
    let any = false;
    for (const id of c.truncated ? [...this.asked.keys()] : c.itemIds)
      any = this.asked.delete(id) || any;
    if (any) this.calm[c.atOnce ? "soon" : "ask"](0);
  }

  private async ask(text: string, ids: ItemID[], question: number): Promise<void> {
    let found: ItemMatch[];
    const ended = this.calm.begin();
    this.retry.stop();
    try {
      found = (await this.client.call("items.matches", { text, ids })).matches;
    } catch {
      if (text !== this.text || this.disposed) return;
      for (const id of ids) if (this.asked.get(id) === question) this.asked.delete(id);
      this.retry.later();
      return;
    } finally {
      ended();
    }
    if (text !== this.text) return;
    this.retry.done();
    const words = new Map(found.map((m) => [m.id, foundWords(m)]));
    let any = false;
    for (const id of ids) {
      if (this.asked.get(id) !== question) continue;
      const now = words.get(id) ?? undefined;
      const was = this.snippets.get(id);
      if (
        now?.snippet === was?.snippet &&
        now?.page === was?.page &&
        now?.detail === was?.detail &&
        now?.describedBy === was?.describedBy
      )
        continue;
      if (now) this.snippets.set(id, now);
      else this.snippets.delete(id);
      any = true;
    }
    if (any) this.changed();
  }

  dispose(): void {
    this.disposed = true;
    this.calm.stop();
    this.retry.stop();
    this.listeners.clear();
  }
}
