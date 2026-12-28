// A small library with looks chosen by hand, for the tests of Sort and Rediscover. A picture is one
// grey, 0 to 255: the mock measures 2 for black to white, so 6 greys apart is 0.047, 17 is just past
// a near-copy (0.13) and 51 is as far as "alike" goes (0.4).
import type { CollectionID, Item, ItemID, ItemKind } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary, type MockOptions } from "@squurl/core-mock";
import { LibraryStore } from "./library.ts";

export const DAY = 86_400_000;
/** The mock's day: 13 November 2026, 9:00 UTC. */
export const NOW = Date.UTC(2026, 10, 13, 9);

export interface Save {
  /** Its grey; a note or file needs none, and a link with one carries a picture of its page. */
  look?: number;
  /** Days since it was added; those listed first are newest when left out. */
  days?: number;
  in?: string[];
  kind?: ItemKind;
  url?: string;
  /** A screenshot, by the time of day in its file's name ("3.07.12 PM"), and the app it shows. */
  shot?: [time: string, app?: string];
}

export interface Given {
  lib: MockLibrary;
  client: CoreClient;
  library: LibraryStore;
  id(name: string): ItemID;
  name(id: ItemID | null | undefined): string;
  names(ids: readonly ItemID[]): string[];
  collection(name: string): CollectionID;
  /** Another client: an agent, or the app in another window. */
  other: CoreClient;
  item(name: string): Promise<Item>;
}

export async function given(
  saves: Record<string, Save>,
  collections: string[] = [],
  options: MockOptions & { wrap?: (client: CoreClient) => CoreClient } = {},
): Promise<Given> {
  const names = Object.keys(saves);
  const lib = new MockLibrary({
    agentAccess: true,
    ...options,
    library: {
      collections: collections.map((name) => ({ name })),
      items: names.map((title, i) => {
        const { look = 0, days, in: at = [] } = saves[title] as Save;
        const grey = look * 0x010101;
        return {
          title,
          age: days === undefined ? (i + 1) * 60_000 : days * DAY,
          width: 100,
          height: 100,
          collections: at,
          palette: [{ color: grey, share: 1000 }],
        };
      }),
    },
  });
  const ids = new Map<string, ItemID>();
  for (const [id, row] of lib.tables.item) {
    const { kind = "image", url, look, shot } = saves[row.title as string] as Save;
    ids.set(row.title as string, id as ItemID);
    row.kind = kind;
    if (url !== undefined) row.url = url;
    if (shot) {
      row.fileName = `Screenshot 2026-11-13 at ${shot[0]}.png`;
      if (shot[1]) row.sourceTitle = shot[1];
    }
    if (kind === "url" && look === undefined) row.width = row.height = 0;
  }
  const connect = (kind: "app" | "agent") =>
    createCoreClient(inProcessTransport(lib.connect({ kind })), { validate: true });
  const client = (options.wrap ?? ((c) => c))(connect("app"));
  const library = new LibraryStore(client, { debounceMs: 0 });
  await library.start();
  const id = (name: string) => {
    const found = ids.get(name);
    if (!found) throw new Error(`no save ${name}`);
    return found;
  };
  const name = (at: ItemID | null | undefined) =>
    [...ids].find(([, i]) => i === at)?.[0] ?? String(at ?? null);
  return {
    lib,
    client,
    library,
    id,
    name,
    names: (list) => list.map(name),
    collection(name) {
      const found = [...lib.tables.collection.values()].find((c) => c.name === name);
      if (!found) throw new Error(`no collection ${name}`);
      return found.id;
    },
    other: connect("agent"),
    async item(name) {
      const [item] = (await client.call("items.get", { ids: [id(name)] })).items;
      if (!item) throw new Error(`${name} is gone`);
      return item;
    },
  };
}

/** Waits until everything asked so far, and what follows from it, has been answered. */
export async function quiet(): Promise<void> {
  for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 0));
}

/** A client whose calls can be held back, failed, and counted. */
export function held(): {
  wrap: (client: CoreClient) => CoreClient;
  hold: () => void;
  release: () => void;
  fail: (command: string | null) => void;
  calls: string[];
} {
  let waiting: (() => void)[] | null = null;
  let failing: string | null = null;
  const calls: string[] = [];
  return {
    calls,
    hold: () => {
      waiting = [];
    },
    release: () => {
      for (const go of waiting ?? []) go();
      waiting = null;
    },
    fail: (command) => {
      failing = command;
    },
    wrap: (client) => ({
      subscribe: client.subscribe,
      call: (async (command: string, ...args: unknown[]) => {
        calls.push(command);
        if (waiting) await new Promise<void>((go) => waiting?.push(go));
        if (command === failing) throw new Error(`${command} failed`);
        return (client.call as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...args);
      }) as CoreClient["call"],
    }),
  };
}
