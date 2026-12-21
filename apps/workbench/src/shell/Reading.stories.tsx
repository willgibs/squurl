// The note at the foot of the rail while many pictures wait to be read (board R12-2, w9).
import { App, type HostServices, type InitialState } from "@squurl/app";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyMediaUrl, storyPreferences } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hook: the story's library, its client, and the pending count the mock reports. */
    __readingMock?: {
      library: MockLibrary;
      client: CoreClient;
      /** Reports `n` pictures waiting to be read and tells the app (`analysis.ready`). */
      setPending(n: number): void;
    };
  }
}

interface Setup {
  /** Pictures waiting to be read when the app starts; absent, the mock counts its own. */
  pending?: number;
  /** Steps on the core before the app mounts. */
  prepare?: (client: CoreClient) => Promise<void>;
  /** Steps on the page once it has settled; the screenshot waits for them. */
  drive?: () => Promise<void>;
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** Waits, frame by frame, until `get` returns something; never on a fixed time. */
async function until<T>(get: () => T | null | undefined | false): Promise<T> {
  for (;;) {
    const v = get();
    if (v) return v;
    await frame();
  }
}

const settled = () =>
  !document.querySelector(".sq-shell [data-settling]:not([data-story-driving])") &&
  !document.querySelector(".sq-shell[data-settling]");

const noteSays = (words: string) =>
  document.querySelector(".sq-shell-reading")?.textContent?.includes(words) ?? false;

function ReadingStory({ pending, prepare, drive }: Setup): ReactElement {
  const [env] = useState(() => {
    // Without a set count, pictures stay unread until `library.finishAnalysis()`.
    const manual = pending === undefined;
    const library = new MockLibrary({
      items: 60,
      seed: 3,
      agentAccess: true,
      analysis: manual ? "manual" : "auto",
    });
    const client = createCoreClient(inProcessTransport(library.connect()));
    let waiting = pending ?? 0;
    if (!manual) library.analysis.pendingCount = () => waiting;
    const setPending = (n: number) => {
      waiting = n;
      library.emit({
        event: "analysis.ready",
        at: new Date().toISOString(),
        itemIds: [],
        truncated: true,
      });
    };
    window.__readingMock = { library, client, setPending };
    const host: HostServices = { mediaUrl: storyMediaUrl, preferences: storyPreferences() };
    return { client, host };
  });
  const [start, setStart] = useState<InitialState | null>(prepare ? null : {});
  const [driving, setDriving] = useState(!!drive);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per story.
  useEffect(() => {
    if (prepare) void prepare(env.client).then(() => setStart({}));
  }, []);
  useEffect(() => {
    if (!start || !drive) return;
    void (async () => {
      await until(settled);
      await drive();
      await frame();
      setDriving(false);
    })();
  }, [start, drive]);

  if (!start) return <div data-settling="" />;
  return (
    <div style={{ display: "contents" }}>
      <App client={env.client} host={env.host} initial={start} />
      {/* Keeps the screenshot waiting until the story's steps are done. */}
      {driving ? <span data-settling="" data-story-driving="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/Reading",
  component: ReadingStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof ReadingStory>;
type Story = StoryObj<typeof ReadingStory>;

/** 1,240 pictures to read, 312 of them done (board R12-2, w9). */
export const Counting: Story = {
  args: {
    pending: 1240,
    drive: async () => {
      await until(() => noteSays("Reading 1,240 pictures"));
      window.__readingMock?.setPending(928);
      await until(() => noteSays("312 done."));
    },
  },
};

/** Just appeared: none done yet. */
export const NoneDone: Story = {
  args: {
    pending: 1240,
    drive: async () => {
      await until(() => noteSays("0 done."));
    },
  },
};

// Original names for the stand-in collections (the sample's six plus these make thirty).
const MORE = (
  "Packaging,Book covers,Signage,Wayfinding,Album art,Editorial,Logos,Ceramics,Textiles,Maps," +
  "Charts,Lettering,Gradients,Icons,Patterns,Facades,Furniture,Lighting,Gardens,Menus," +
  "Stamps,Tickets,Posters in the wild,Night photos"
).split(",");

/** Thirty collections: the list scrolls to its end; the note, Hidden and Trash stay in view. */
export const LongList: Story = {
  args: {
    pending: 1240,
    prepare: async (client) => {
      for (const name of MORE) await client.call("collections.create", { name });
    },
    drive: async () => {
      await until(() => noteSays("Reading 1,240 pictures"));
      window.__readingMock?.setPending(928);
      await until(() => noteSays("312 done."));
      const list = await until(() =>
        document.querySelectorAll(".sq-shell-rail-list .sq-rail-row").length >= 32
          ? document.querySelector<HTMLElement>(".sq-shell-rail-list")
          : null,
      );
      list.scrollTop = list.scrollHeight;
    },
  },
};

/** For the interaction tests: 99 waiting, so no note until the test reports more. */
export const Quiet: Story = { args: { pending: 99 }, tags: ["no-snap"] };

/** For the interaction tests: the mock counts its own pictures and reads them when told. */
export const MockCounts: Story = { args: {}, tags: ["no-snap"] };
