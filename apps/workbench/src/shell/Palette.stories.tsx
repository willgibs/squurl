// The command palette in the app shell, on the in-browser mock core. The interaction tests
// drive it through `window.__paletteMock`: they can hold the core's answer for one text, to
// check that an older answer never replaces a newer one.
import type { ItemsQueryParams } from "@squurl/api/types";
import { App, type HostServices } from "@squurl/app";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useState } from "react";
import { storyMediaUrl } from "./fakeHost.ts";

declare global {
  interface Window {
    __paletteMock?: {
      library: MockLibrary;
      /** The core holds its `items.query` answer for this text until `release`. */
      hold(text: string): void;
      release(text: string): void;
      /** `items.query` calls with a text filter, in order. */
      searches(): string[];
      /** The titles the palette should show for a text, asked of the core directly. */
      titles(text: string): Promise<string[]>;
      /** Any command, straight to the core (to make hostile names, say). */
      call(command: string, params?: unknown): Promise<unknown>;
    };
  }
}

const plainHost: HostServices = { mediaUrl: storyMediaUrl };

function PaletteStory({ items = 60 }: { items?: number }): ReactElement {
  // A large library skips the Inbox count, which the mock core computes slowly.
  const [library] = useState(() => (items > 5000 ? { countInbox: false } : undefined));
  const [client] = useState(() => {
    const library = new MockLibrary({ items, seed: 3 });
    const real = createCoreClient(inProcessTransport(library.connect()));
    const holding = new Set<string>();
    const waiting = new Map<string, () => void>();
    const searches: string[] = [];
    const call = (async (command: string, params?: unknown) => {
      const text = (params as ItemsQueryParams | undefined)?.filter?.text;
      if (command === "items.query" && text !== undefined) {
        searches.push(text);
        if (holding.has(text)) await new Promise<void>((r) => waiting.set(text, r));
      }
      return (real.call as (c: string, p?: unknown) => Promise<unknown>)(command, params);
    }) as CoreClient["call"];
    window.__paletteMock = {
      library,
      hold: (t) => holding.add(t),
      release: (t) => {
        holding.delete(t);
        waiting.get(t)?.();
      },
      searches: () => [...searches],
      call: (command, params) =>
        (real.call as (c: string, p?: unknown) => Promise<unknown>)(command, params),
      titles: async (text) => {
        const res = await real.call("items.query", {
          filter: { text },
          sort: "best_match",
          limit: 5,
        });
        const got = await real.call("items.get", { ids: res.rows.map((r) => r[0]) });
        const byId = new Map(got.items.map((i) => [i.id, i.title ?? ""]));
        return res.rows.map((r) => byId.get(r[0]) ?? "");
      },
    };
    return {
      subscribe: real.subscribe,
      onReconnect: (h) => real.onReconnect?.(h) ?? (() => {}),
      call,
    } satisfies CoreClient;
  });
  return <App client={client} host={plainHost} {...(library ? { library } : {})} />;
}

export default {
  title: "App/Palette",
  component: PaletteStory,
  parameters: { layout: "fullscreen" },
  // Closed at rest, it looks like App/Shell; the tests open it.
  tags: ["snap-wide", "no-snap"],
} satisfies Meta<typeof PaletteStory>;
type Story = StoryObj<typeof PaletteStory>;

/** A library of 60 items; Cmd+K opens the palette. */
export const Library: Story = { args: {} };

/** 50,000 items, for measuring typing to results; not in the test runs. */
export const Large: Story = { args: { items: 50_000 } };
