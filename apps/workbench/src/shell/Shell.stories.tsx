// The app shell in each state, on the in-browser mock core. Lives in the workbench (an app), not
// in packages/app, because building a mock client means importing a transport.
import type { ItemsQueryResult } from "@squurl/api/types";
import { App, type HostServices, type InitialState } from "@squurl/app";
import "@squurl/app/styles.css";
import { sampleHost } from "@squurl/app/sample";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useState } from "react";

declare global {
  interface Window {
    /** Test hooks: the mock library and a second client (an agent) on it. */
    __shellMock?: { library: MockLibrary; agent: CoreClient };
  }
}

interface Setup {
  items?: number;
  initial?: InitialState;
  /** The data is the sample library: the shell shows the marker. */
  sample?: boolean;
  /** "loading" never answers queries; "locked" refuses every call (the error state). */
  core?: "ok" | "loading" | "locked";
}

/** Colour placeholders only, so screenshots do not wait on image decoding. */
const plainHost: HostServices = { mediaUrl: () => undefined };

function ShellStory({ items = 60, initial, sample = false, core = "ok" }: Setup): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary({ items, seed: 3, agentAccess: true }); // the story agent writes
    if (core === "locked") library.locked = true;
    let client: CoreClient = createCoreClient(inProcessTransport(library.connect()));
    if (core === "loading") {
      const real = client;
      client = {
        subscribe: real.subscribe,
        onReconnect: (h) => real.onReconnect?.(h) ?? (() => {}),
        call: ((command: string, ...args: unknown[]) =>
          command === "items.query"
            ? new Promise<ItemsQueryResult>(() => {})
            : (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(
                command,
                ...args,
              )) as CoreClient["call"],
      };
    }
    const agent = createCoreClient(
      inProcessTransport(library.connect({ kind: "agent", name: "Story agent" })),
    );
    window.__shellMock = { library, agent };
    if (!sample) return { client, host: plainHost };
    return sampleHost(client, { noArt: true });
  });
  const app = <App client={env.client} host={env.host} {...(initial ? { initial } : {})} />;
  // Its queries never answer, so it never settles: the screenshot helper takes it as it is.
  return core === "loading" ? (
    <div data-never-settles="" style={{ display: "contents" }}>
      {app}
    </div>
  ) : (
    app
  );
}

export default {
  title: "App/Shell",
  component: ShellStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof ShellStory>;
type Story = StoryObj<typeof ShellStory>;

/** A library of 60 items under the rail and the toolbar. */
export const Populated: Story = { args: {} };
/** A new, empty library. */
export const Empty: Story = { args: { items: 0 } };
/** Layout pages have not arrived. */
export const Loading: Story = { args: { core: "loading" } };
/** Three items selected: the rings, the ticks and the selection bar. */
export const Selection: Story = { args: { initial: { select: 3 } } };
/** A search that matches nothing. */
export const NoResults: Story = { args: { initial: { search: "zzzz" } } };
/** The core refuses every call. */
export const ErrorState: Story = { args: { core: "locked" } };
/** The sample library, marked as such at the foot of the rail. */
export const SampleLibrary: Story = { args: { sample: true } };
/** For the interaction tests: a live library with sample media for added items. */
export const Playground: Story = { args: { items: 40, sample: true }, tags: ["no-snap"] };
