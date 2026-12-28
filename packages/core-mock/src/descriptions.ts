// Descriptions in the mock core (packages/api/README.md, "Descriptions"): what a picture shows, by an
// agent and, on top of that, by the person. The Swift core does the same
// (native/Sources/SquurlStore/LibraryStore+Descriptions.swift).
import type { CommandName, ParamsOf, ResultOf } from "@squurl/api/commands";
import { descriptionWords, holdsAddress } from "@squurl/api/description-words";
import { DESCRIPTION_MAX, DESCRIPTIONS_REMOVE_MAX } from "@squurl/api/limits";
import { firstMatch, snippet } from "@squurl/api/text-search";
import type {
  ClientKind,
  ClientStamp,
  DescriptionOrigin,
  DescriptionOutcome,
  ItemDescription,
  ItemID,
  ItemMatch,
} from "@squurl/api/types";
import { isRead } from "./analysis.ts";
import type { SavedDescription } from "./collection-file.ts";
import type { Context, MockLibrary } from "./library.ts";
import { sentence } from "./sentences.ts";
import { type ItemRow, MockError, type Tx } from "./store.ts";

export interface DescriptionRow {
  itemId: ItemID;
  /** The person's own, which lies over an agent's; without words it says that there is to be none. */
  own: boolean;
  words?: string;
  language?: string;
  /** The picture it was written for (`pictureOf`). */
  picture: string;
  origin: DescriptionOrigin;
  madeBy: ClientStamp;
  createdAt: number;
  updatedAt: number;
  rev: number;
}

/** What came with a collection file: an agent's, or the sender's own, which nobody here wrote. */
export function describeSent(
  tx: Tx,
  item: ItemRow,
  said: SavedDescription,
  by: { id: ClientStamp["clientId"]; name: string; kind: ClientKind },
): void {
  const { words, language, app } = said;
  const byAgent = said.by === "agent";
  const name = byAgent ? (app ? { clientName: app } : {}) : { clientName: by.name };
  const row: DescriptionRow = {
    ...{ itemId: item.id, own: false, words, ...(language ? { language } : {}) },
    picture: pictureOf(item),
    origin: byAgent ? "agent" : "sender",
    madeBy: { clientId: by.id, ...name, clientKind: byAgent ? "agent" : by.kind },
    ...{ createdAt: tx.now, updatedAt: tx.now, rev: 0 },
  };
  tx.put("item_description", descriptionKey(row), row);
}

type DescriptionCommand = Extract<CommandName, `descriptions.${string}`>;

const keyOf = (id: ItemID, own: boolean) => `${id}/${own ? "own" : "written"}`;
export const descriptionKey = (row: Pick<DescriptionRow, "itemId" | "own">): string =>
  keyOf(row.itemId, row.own);

/** What tells an item's picture from another: its bytes, or of a link's what the mock keeps of it. */
const pictureOf = (row: ItemRow): string =>
  row.kind === "url" || row.kind === "post"
    ? `${row.mime ?? ""} ${row.width} ${row.height} ${row.byteSize ?? 0}`
    : row.contentKey;

/** The short mark of an item's picture that goes out with it (FNV-1a of `pictureOf`). */
export function pictureVersion(row: ItemRow): string {
  let hash = 0x811c9dc5;
  for (const c of pictureOf(row)) hash = Math.imul(hash ^ (c.codePointAt(0) ?? 0), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** The picture of words that were said of one the item no longer has. */
const EARLIER = "";

const rowOf = (lib: MockLibrary, id: ItemID, own: boolean) =>
  lib.tables.item_description.get(keyOf(id, own));

/** The description that stands: the person's own word on it if there is one, else an agent's. */
function standing(lib: MockLibrary, id: ItemID): (DescriptionRow & { words: string }) | undefined {
  const row = rowOf(lib, id, true) ?? rowOf(lib, id, false);
  return row?.words ? { ...row, words: row.words } : undefined;
}

/** The words a search reads. */
export const descriptionText = (lib: MockLibrary, id: ItemID): string | undefined =>
  standing(lib, id)?.words;

export function descriptionView(lib: MockLibrary, item: ItemRow): ItemDescription | undefined {
  const row = standing(lib, item.id);
  return (
    row && {
      words: row.words,
      origin: row.origin,
      madeBy: { ...row.madeBy },
      writtenAt: new Date(row.updatedAt).toISOString(),
      ...(row.language ? { language: row.language } : {}),
      ...(row.picture === pictureOf(item) ? {} : { earlierPicture: true as const }),
    }
  );
}

/** What `items.matches` says of a description. */
export function descriptionMatch(
  query: string[],
  lib: MockLibrary,
  id: ItemID,
): ItemMatch["description"] {
  const row = standing(lib, id);
  const at = firstMatch(query, row?.words, "description");
  return row && at ? { snippet: snippet(row.words, at), origin: row.origin } : undefined;
}

/** `ItemFilter.description`. */
export function isDescribed(lib: MockLibrary, item: ItemRow, as: "written" | "wanted"): boolean {
  if (as === "written") return standing(lib, item.id) !== undefined;
  if (item.hiddenAt !== undefined || item.trashedAt !== undefined || !isRead(item)) return false;
  if (rowOf(lib, item.id, true)) return false;
  const row = rowOf(lib, item.id, false);
  return !row || row.picture !== pictureOf(item);
}

type Refusal = Pick<DescriptionOutcome, "status" | "reason">;

/** Why an agent, or the command line, may not write or remove this one; undefined when it may. */
function keptFrom(ctx: Context, item: ItemRow, replace: boolean): Refusal | undefined {
  if (item.hiddenAt !== undefined || item.trashedAt !== undefined) {
    return { status: "refused", reason: "out_of_reach" };
  }
  if (rowOf(ctx.lib, item.id, true)) return { status: "kept", reason: "by_person" };
  const written = rowOf(ctx.lib, item.id, false);
  if (!written || written.picture !== pictureOf(item)) return undefined;
  if (written.origin === "sender") return { status: "kept", reason: "by_person" };
  return !replace && written.madeBy.clientId !== ctx.client.id
    ? { status: "kept", reason: "by_another" }
    : undefined;
}

function refused(item: ItemRow, words: string, own: boolean, stands: boolean): Refusal | undefined {
  const no = (reason: DescriptionOutcome["reason"]): Refusal =>
    ({ status: "refused", reason }) as Refusal;
  if (!isRead(item) && !(own && stands)) return no("no_picture");
  if (Array.from(words).length > DESCRIPTION_MAX) return no("too_long");
  return !own && holdsAddress(words) ? no("address") : undefined;
}

export const descriptionHandlers: {
  [K in DescriptionCommand]: (ctx: Context, params: ParamsOf<K>) => ResultOf<K>;
} = {
  "descriptions.write": (ctx, p) => {
    const { lib, client } = ctx;
    const twice = p.descriptions.findIndex((d, i) =>
      p.descriptions.slice(0, i).some((before) => before.id === d.id),
    );
    if (twice >= 0) {
      throw new MockError("INVALID", `${ctx.command}: invalid request`, undefined, [
        { path: `$.params.descriptions[${twice}].id`, message: "this item is named twice" },
      ]);
    }
    const own = client.kind === "app";
    const { value: outcomes, activityId } = ctx.write(
      (all: DescriptionOutcome[]) => {
        const how = (status: DescriptionOutcome["status"]) =>
          all.filter((one) => one.status === status).length;
        return sentence.described(how("written"), how("removed"));
      },
      (tx) =>
        p.descriptions.map(({ id, words: given, pictureVersion: seen }): DescriptionOutcome => {
          const item = lib.tables.item.get(id);
          if (!item) return { id, status: "missing" };
          const kept = own ? undefined : keptFrom(ctx, item, p.replace ?? false);
          if (kept) return { id, ...kept };
          const stands = standing(lib, id);
          const isOfEarlier = seen !== undefined && seen !== pictureVersion(item);
          if (isOfEarlier && stands?.picture === pictureOf(item)) {
            return { id, status: "kept", reason: "earlier_picture" };
          }
          const picture = isOfEarlier ? EARLIER : pictureOf(item);
          const words = descriptionWords(given ?? "");
          const key = keyOf(id, own);
          if (!words) {
            if (!stands) return { id, status: "unchanged" };
            if (!own) tx.delete("item_description", key);
          } else {
            const no = refused(item, words, own, stands !== undefined);
            if (no) return { id, ...no };
            const same =
              stands?.words === words &&
              (own || (stands.language === p.language && stands.picture === picture));
            if (same) return { id, status: "unchanged" };
          }
          if (words || own) {
            const before = lib.tables.item_description.get(key);
            tx.put("item_description", key, {
              itemId: id,
              own,
              ...(words ? { words } : {}),
              ...(words && p.language ? { language: p.language } : {}),
              picture,
              origin: own ? "user" : "agent",
              madeBy: { clientId: client.id, clientName: client.name, clientKind: client.kind },
              createdAt: before?.createdAt ?? tx.now,
              updatedAt: tx.now,
              rev: before?.rev ?? 0,
            });
          }
          if (!words) return { id, status: "removed" };
          return { id, status: "written", ...(isOfEarlier ? { reason: "earlier_picture" } : {}) };
        }),
    );
    return { outcomes, activityId };
  },

  "descriptions.removeAll": (ctx) => {
    if (ctx.client.kind !== "app" && ctx.client.kind !== "cli") {
      throw new MockError(
        "SCOPE_DENIED",
        "only the app and the command line remove every description",
        { reason: "person_only" },
      );
    }
    const all = [...ctx.lib.tables.item_description].filter(
      ([key, row]) =>
        !row.own &&
        row.origin !== "sender" &&
        !(ctx.lib.sight.seer === "agent" && ctx.lib.sight.hidesItem(key.split("/")[0] as string)),
    );
    const written = all.slice(0, DESCRIPTIONS_REMOVE_MAX);
    const { activityId } = ctx.write(sentence.removedDescriptions(written.length), (tx) => {
      for (const [key] of written) tx.delete("item_description", key);
    });
    return { removed: written.length, left: all.length - written.length, activityId };
  },
};
