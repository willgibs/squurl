// Host services for the sample library (the mock core): procedural art for seeded items, and the
// bytes of anything added in this session shown from memory. Takes any CoreClient; it never
// creates a transport, so the host app decides where the mock runs.
import type { AddDataInput, Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import type { HostServices } from "../src/host.ts";
import { POOL } from "./art.ts";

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
}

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
    sample: true,
    mediaUrl(item: Item) {
      const own = added.get(item.id);
      if (own) return own;
      if (options.noArt) return undefined;
      return `${base}/${hash(item.id) % POOL}.png`;
    },
  };
  return { client: wrapped, host };
}
