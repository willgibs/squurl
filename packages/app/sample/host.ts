// Host services for the sample library (the mock core): the samples' own pictures or procedural
// art for generated items, and the bytes of anything added in this session shown from memory.
// Takes any CoreClient; it never creates a transport, so the host app decides where the mock runs.
import type { AddDataInput, Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import type { HostPreferences, HostServices, MediaUse } from "../src/host.ts";
import type { CardSize } from "../src/shell/views.ts";
import { POOL } from "./art.ts";
import { samplesLifted } from "./lifted.ts";

const hash = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

export interface SampleHostOptions {
  /** Where `sampleArt()` puts the art, relative to the page. Default "./sample-art". */
  artBase?: string;
  /** Show no art at all (colour placeholders only): deterministic screenshots. */
  noArt?: boolean;
  /**
   * The samples with pictures: the file of one, undefined for any other item. No art is shown
   * then: a save that is no sample shows its own bytes, or its colour.
   */
  pictureOf?(item: Item): string | undefined;
  /** The address of a picture that is no sample's file, for a use: somebody's own, in this page. */
  ownUrl?(item: Item, use: MediaUse): string | undefined;
}

/**
 * A sample's picture for a use, one of the site's files, which both products serve beside their
 * page: the grid file (640 px wide) for a card at Small and Medium, whose widest are about 330
 * points; the full one for a card at Large and for the focused view (scripts/new-samples.ts makes
 * both). A mark takes the grid file, the smallest there is.
 */
export function samplePicture(file: string, use: MediaUse, size?: CardSize): string {
  const full = use !== "mark" && (use !== "card" || size === "large");
  return `./samples/${full ? "full" : "grid"}/${file}.webp`;
}

/** The loop of a sample that is a video, beside its pictures. */
const sampleLoop = (file: string): string => `./samples/play/${file}.mp4`;

/**
 * Wraps a client of the mock core: items added through it keep an object URL of their bytes, so
 * a dropped image shows at once. (In the Mac app's sample mode the CSP refuses `blob:` images,
 * so those show their colour only.)
 */
export function sampleHost(
  client: CoreClient,
  options: SampleHostOptions = {},
): { client: CoreClient; host: HostServices } {
  const base = options.artBase ?? "./sample-art";
  const added = new Map<ItemID, string>();
  const canBlob = typeof URL !== "undefined" && typeof URL.createObjectURL === "function";

  const wrapped: CoreClient = {
    subscribe: (handler) => client.subscribe(handler),
    // A store refetches when the core is back; a wrapper that dropped this would hide it.
    ...(client.onReconnect ? { onReconnect: client.onReconnect.bind(client) } : {}),
    call: (async (command: string, ...args: unknown[]) => {
      const result = await (client.call as (c: string, ...a: unknown[]) => Promise<unknown>)(
        command,
        ...args,
      );
      if (command === "items.add" && canBlob) {
        const inputs = (args[0] as { inputs: { kind: string }[] }).inputs;
        const { outcomes } = result as {
          outcomes: { status: string; index: number; id: ItemID }[];
        };
        for (const o of outcomes) {
          const input = inputs[o.index] as AddDataInput | undefined;
          if (o.status !== "added" || input?.kind !== "data" || added.has(o.id)) continue;
          const bytes = Uint8Array.from(atob(input.base64), (c) => c.charCodeAt(0));
          added.set(o.id, URL.createObjectURL(new Blob([bytes], { type: input.mime })));
        }
      }
      return result;
    }) as CoreClient["call"],
  };

  const host: HostServices = {
    sample: !options.ownUrl,
    mediaUrl(item, use, size) {
      const own = added.get(item.id) ?? options.ownUrl?.(item, use);
      if (own) return own;
      if (options.pictureOf) {
        const file = options.pictureOf(item);
        if (file === undefined) return undefined;
        const plays = use === "play" && item.kind === "video";
        return plays ? sampleLoop(file) : samplePicture(file, use, size);
      }
      if (options.noArt) return undefined;
      return `${base}/${hash(item.id) % POOL}.png`;
    },
    liftedUrl(item, lift) {
      const file = added.has(item.id) ? undefined : options.pictureOf?.(item);
      return file && samplesLifted(file, lift);
    },
  };
  return { client: wrapped, host };
}

/** The one item of the page's localStorage that holds a browser's preferences. */
export const PREFERENCES_ITEM = "squurl.preferences";

/**
 * Preferences in a browser (`just dev`): the page's localStorage, under one item. Every access is
 * guarded: a browser that refuses storage gives a store that forgets.
 */
export function browserPreferences(): HostPreferences {
  const read = (): Map<string, string> => {
    const values = new Map<string, string>();
    try {
      const stored: unknown = JSON.parse(window.localStorage.getItem(PREFERENCES_ITEM) ?? "{}");
      if (stored && typeof stored === "object" && !Array.isArray(stored)) {
        for (const [key, value] of Object.entries(stored)) {
          if (typeof value === "string") values.set(key, value);
        }
      }
    } catch {
      // Refused or damaged: none, and the next change replaces it.
    }
    return values;
  };
  return {
    initial: Object.fromEntries(read()),
    set(key, value) {
      const values = read();
      if (value === null) values.delete(key);
      else values.set(key, value);
      try {
        window.localStorage.setItem(PREFERENCES_ITEM, JSON.stringify(Object.fromEntries(values)));
      } catch {
        // Refused (no storage, a full quota): the choice lasts for the run.
      }
    },
  };
}

/**
 * Preferences in memory only (the workbench), empty unless given starting values. `initial` is
 * what it holds when read, so an app mounted again on it starts as after a restart.
 */
export function memoryPreferences(start: Readonly<Record<string, string>> = {}): HostPreferences {
  const values = new Map(Object.entries(start));
  return {
    get initial() {
      return Object.fromEntries(values);
    },
    set(key, value) {
      if (value === null) values.delete(key);
      else values.set(key, value);
    },
  };
}
