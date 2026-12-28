// The whole app on the mock core with a library of 10,000 items, for `just bench clicks`
// (tests/bench/clicks.spec.ts): how fast the interface answers each common action. Not in the
// screenshot matrix or the interaction tests. Colour placeholders only, as in App/Shell, so no
// picture decoding is timed.
import { App, type HostServices } from "@squurl/app";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useState } from "react";
import { storyMediaUrl } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hooks for the bench: the library and what the palette should list for a text. */
    __benchMock?: {
      library: MockLibrary;
      /** The titles of the saves the palette lists for a text, asked of the core directly. */
      titles(text: string): Promise<string[]>;
      /** The size in characters of each time the window said what is open and selected, in order. */
      told: number[];
      /** An agent app's own connection. */
      agent: CoreClient;
    };
  }
}

const plainHost: HostServices = { mediaUrl: storyMediaUrl };
// The mock core counts the Inbox by reading every item, which the real core does not: left out,
// as in App/Palette's large story, so the bench times the interface and not that count.
const LIBRARY = { countInbox: false };

function BenchStory({ items }: { items: number }): ReactElement {
  const [client] = useState(() => {
    const library = new MockLibrary({ items, seed: 3, agentAccess: true });
    const own = createCoreClient(inProcessTransport(library.connect()));
    const told: number[] = [];
    const client: CoreClient = {
      subscribe: own.subscribe,
      call: ((command: string, params: unknown, ...rest: unknown[]) => {
        if (command === "view.set") told.push(JSON.stringify(params).length);
        return (own.call as (...a: unknown[]) => Promise<unknown>)(command, params, ...rest);
      }) as CoreClient["call"],
    };
    const app = library.connect({ kind: "agent", name: "Claude Desktop", scopes: ["read"] });
    window.__benchMock = {
      library,
      told,
      agent: createCoreClient(inProcessTransport(app)),
      titles: async (text) => {
        const res = await client.call("items.query", {
          filter: { text },
          sort: "newest",
          limit: 5,
        });
        const got = await client.call("items.get", { ids: res.rows.map((r) => r[0]) });
        const byId = new Map(got.items.map((i) => [i.id, i.title ?? ""]));
        return res.rows.map((r) => byId.get(r[0]) ?? "");
      },
    };
    return client;
  });
  return <App client={client} host={plainHost} library={LIBRARY} />;
}

export default {
  title: "App/Bench",
  component: BenchStory,
  parameters: { layout: "fullscreen" },
  tags: ["no-snap"],
} satisfies Meta<typeof BenchStory>;
type Story = StoryObj<typeof BenchStory>;

/** 10,000 items, the size of the launch budget (docs/performance.md). */
export const Library: Story = { args: { items: 10_000 } };
