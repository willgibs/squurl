// The shared text-search table (text-pairs.json) as scenario steps, so any core can play it
// (scenario 39). Both cores' unit tests read the same JSON.
import { readFileSync } from "node:fs";
import { crc32 } from "node:zlib";
import type { Step } from "./runner.ts";

export interface TextPairCase {
  item: {
    title?: string;
    note?: string;
    author?: string;
    sourceUrl?: string;
    sourceTitle?: string;
    /** A link with this address. */
    url?: string;
    /** An image added from bytes with this file name. */
    fileName?: string;
  };
  tags?: string[];
  then?: { rename?: [string, string]; remove?: string; delete?: string };
  queries: [string, boolean][];
}

export interface TextPairTable {
  about: string;
  cases: TextPairCase[];
}

export const TEXT_PAIRS_URL = new URL("./text-pairs.json", import.meta.url);

/** A 4 by 2 PNG: the image a fileName case adds. */
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGM4YaMBRwzIHAB++glhzkZgJwAAAABJRU5ErkJggg==";

/**
 * The PNG with a text chunk naming case `n` before its end, so each fileName case adds bytes of
 * its own: the same bytes again would be a duplicate of the item before it, even in the trash.
 */
function pngOfCase(n: number): string {
  const png = Buffer.from(PNG, "base64");
  const body = Buffer.from(`tEXtComment\0case ${n + 1}`, "latin1");
  const chunk = Buffer.alloc(body.length + 8);
  chunk.writeUInt32BE(body.length - 4, 0);
  body.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(body), body.length + 4);
  const end = png.length - 12; // IEND: length, type and check, no data.
  return Buffer.concat([png.subarray(0, end), chunk, png.subarray(end)]).toString("base64");
}

export function loadTextPairs(url: URL = TEXT_PAIRS_URL): TextPairTable {
  return JSON.parse(readFileSync(url, "utf8")) as TextPairTable;
}

function input(item: TextPairCase["item"], n: number): Record<string, unknown> {
  const { url, fileName, note, ...details } = item;
  if (url !== undefined) return { kind: "url", url, ...(note ? { note } : {}), ...details };
  if (fileName !== undefined) {
    return {
      kind: "data",
      mime: "image/png",
      base64: pngOfCase(n),
      fileName,
      ...(note ? { note } : {}),
      ...details,
    };
  }
  if (!note) throw new Error("text-pairs: a note case needs note text");
  return { kind: "note", text: note, ...details };
}

/** Each case: add its item, tag it, change its tags, ask each query, then trash it. */
export function textPairSteps(table: TextPairTable): Step[] {
  const steps: Step[] = [];
  for (const [n, c] of table.cases.entries()) {
    const id = `item${n}`;
    const tagVar = (name: string) => `tag${n}_${c.tags?.indexOf(name) ?? -1}`;
    steps.push({
      call: "items.add",
      params: { inputs: [input(c.item, n)] },
      expect: { result: { outcomes: [{ status: "added" }] } },
      save: { [id]: "result.outcomes.0.id" },
      note: `case ${n + 1}: adding its item`,
    });
    for (const [t, name] of (c.tags ?? []).entries()) {
      steps.push({
        call: "tags.add",
        params: { name, itemIds: [`\${${id}}`] },
        save: { [`tag${n}_${t}`]: "result.tag.id" },
      });
    }
    const { rename, remove, delete: del } = c.then ?? {};
    if (rename) {
      steps.push({
        call: "tags.rename",
        params: { id: `\${${tagVar(rename[0])}}`, name: rename[1] },
      });
    }
    if (remove) {
      steps.push({
        call: "tags.remove",
        params: { id: `\${${tagVar(remove)}}`, itemIds: [`\${${id}}`] },
      });
    }
    if (del) steps.push({ call: "tags.delete", params: { id: `\${${tagVar(del)}}` } });
    for (const [query, found] of c.queries) {
      steps.push({
        call: "items.query",
        params: { filter: { text: query } },
        expect: { result: { total: found ? 1 : 0 } },
        note: `case ${n + 1}: ${JSON.stringify(query)} should ${found ? "" : "not "}find the item`,
      });
    }
    steps.push({ call: "items.trash", params: { ids: [`\${${id}}`] } });
  }
  return steps;
}
