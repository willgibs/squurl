// The proof that the walks see: what the core gives the page, changed on its way, each time as a
// fault that the interface's stories cannot show, because their core and their page are made of the
// same types. `SQUURL_REAL_SPOIL=<name> just real` has to end red; the README says in which walks.
import type { ResponseEnvelope } from "@squurl/api/types";

type Row = Record<string, unknown>;
interface Spoil {
  answer?(command: string, result: { items?: Row[]; rows?: unknown[] }): void;
  preview?(file: Buffer): Buffer;
}

const SPOILS: Record<string, Spoil> = {
  /** A field under another name: what a note says and where a link leads. */
  renamed: {
    answer(_, { items }) {
      for (const item of items ?? []) {
        Object.assign(item, { text: item.note, address: item.url });
        delete item.note;
        delete item.url;
      }
    },
  },
  /** A list without its last row, under a total that still counts it. */
  "one-short": {
    answer(command, { rows }) {
      if (command === "items.query") rows?.pop();
    },
  },
  /** Previews with nothing in them, at addresses that answer. */
  "empty-previews": { preview: () => Buffer.alloc(0) },
};

const name = process.env.SQUURL_REAL_SPOIL;
const spoil = name ? SPOILS[name] : undefined;
if (name && !spoil)
  throw new Error(`SQUURL_REAL_SPOIL is one of ${Object.keys(SPOILS).join(", ")}, not “${name}”`);

export function spoiled(command: string, answer: ResponseEnvelope): ResponseEnvelope {
  if (answer.status === "ok") spoil?.answer?.(command, answer.result as object);
  return answer;
}

export const spoiledPreview = (file: Buffer): Buffer => spoil?.preview?.(file) ?? file;
