// The first launch (round 14, R14-2, A, A and A): the empty library's start with its three ways
// in, the drop over it, and the sample library opened and left at run time. The host here stands
// in for the Mac app's: the person's library is one mock core and `sampleLibrary` makes a fresh
// second one each time, as the Mac app makes a fresh worker. Drags and pastes are the page's own
// events with a built DataTransfer; nothing reaches the system's drag or pasteboard.
import type { ItemID } from "@squurl/api/types";
import { App, type HostServices, type SampleSession, type UpdateState } from "@squurl/app";
import "@squurl/app/styles.css";
import {
  type CoreClient,
  createCoreClient,
  inProcessTransport,
  type Transport,
} from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyHost } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hooks: the person's library, each sample library made, and how many were closed. */
    __firstLaunch?: {
      real: MockLibrary;
      client: CoreClient;
      samples: MockLibrary[];
      closed: number;
      /** The extension's Show in Squurl, as the Mac host sends it (`onShowItem`). */
      showItem?: (id: ItemID) => void;
    };
  }
}

interface Setup {
  /** Saves already in the person's library. */
  items?: number;
  /** The host offers no samples (a browser, the site's demo, `--sample-library`). */
  noSamples?: boolean;
  /** The samples' core never starts. */
  failing?: boolean;
  /** An update is ready: its note sits at the rail's foot. */
  update?: boolean;
  /** Steps on the page once it has settled; the screenshot waits for them. */
  drive?: () => Promise<void>;
}

const READY: UpdateState = {
  phase: "ready",
  reason: null,
  automatic: true,
  current: "1.0",
  available: "1.1",
  lastChecked: "2026-11-13T09:12:00.000Z",
  error: null,
  noteDismissed: false,
  updatedFrom: null,
};

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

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

const button = (words: string) =>
  until(() =>
    [...document.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent === words,
    ),
  );

/** Opens the samples from the start and waits for their note and their cards. */
async function trySamples(): Promise<void> {
  (await button("Try the sample library")).click();
  await until(() => document.querySelector(".sq-shell-rail-foot [role='note']"));
  await frame();
  await until(settled);
}

function FirstLaunchStory({ items = 0, noSamples, failing, update, drive }: Setup): ReactElement {
  const [env] = useState(() => {
    const real = new MockLibrary({ items, seed: 3, agentAccess: true });
    const client = createCoreClient(inProcessTransport(real.connect()));
    const hooks: NonNullable<Window["__firstLaunch"]> = {
      real,
      client,
      samples: [],
      closed: 0,
    };
    window.__firstLaunch = hooks;
    const sampleLibrary = (): SampleSession => {
      const library = new MockLibrary({ items: 200, seed: 7, name: "Sample library" });
      hooks.samples.push(library);
      if (failing) library.locked = true;
      // As the Mac app's ended worker: once closed, nothing answers and no event comes.
      const core = inProcessTransport(library.connect());
      let ended = false;
      const transport: Transport = {
        send: (request) => (ended ? new Promise(() => {}) : core.send(request)),
        subscribe: (handler) =>
          core.subscribe((event) => {
            if (!ended) handler(event);
          }),
      };
      return {
        client: createCoreClient(transport),
        mediaUrl: () => undefined,
        close: () => {
          ended = true;
          hooks.closed++;
        },
      };
    };
    const base: HostServices = {
      mediaUrl: () => undefined,
      ...(noSamples ? {} : { sampleLibrary }),
      onShowItem: (listener) => {
        hooks.showItem = listener;
        return () => {
          if (hooks.showItem === listener) delete hooks.showItem;
        };
      },
    };
    return { client, host: storyHost(base, false, {}, update ? READY : undefined) };
  });
  const [driving, setDriving] = useState(!!drive);
  useEffect(() => {
    if (!drive) return;
    void (async () => {
      await until(settled);
      await drive();
      await frame();
      setDriving(false);
    })();
  }, [drive]);
  return (
    <div style={{ display: "contents" }}>
      <App client={env.client} host={env.host} />
      {driving ? <span data-settling="" data-story-driving="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/First launch",
  component: FirstLaunchStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof FirstLaunchStory>;
type Story = StoryObj<typeof FirstLaunchStory>;

/** w1: the empty library, the acorn and the three ways in. */
export const Empty: Story = {};

/** Round 15, point 3: the width at which the row no longer fits and the buttons stack. */
export const EmptyStacked: Story = { tags: ["snap-width-760"] };

/** The smallest window: the buttons stacked, the acorn, title and line in view. */
export const EmptySmallest: Story = { tags: ["snap-width-720", "snap-height-500"] };

/** w4: files held over the empty library: the grid area's ink edge and the words by the pointer. */
export const DropOverEmpty: Story = {
  args: {
    drive: async () => {
      const area = await until(() => document.querySelector(".sq-shell-grid-area"));
      const dt = new DataTransfer();
      dt.items.add(
        new File([new Uint8Array([137, 80, 78, 71])], "poster.png", { type: "image/png" }),
      );
      const r = area.getBoundingClientRect();
      const at = { clientX: r.left + r.width * 0.5, clientY: r.top + r.height * 0.66 };
      for (const type of ["dragenter", "dragover"]) {
        area.dispatchEvent(
          new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, ...at }),
        );
      }
      await until(() => document.querySelector(".sq-shell-drop-edge"));
    },
  },
};

/** w7: the samples open, the rail's marker grown into a note with Leave. */
export const SamplesOpen: Story = { args: { drive: trySamples } };

/** The sample note above the update note, which stays at the very foot. */
export const SamplesWithUpdate: Story = { args: { update: true, drive: trySamples } };

/** w9: a picture pasted while the samples are open went to the person's own library. */
export const SamplesAdded: Story = {
  args: {
    drive: async () => {
      await trySamples();
      const dt = new DataTransfer();
      dt.items.add(
        new File([new Uint8Array([137, 80, 78, 71])], "chair.png", { type: "image/png" }),
      );
      document.body.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
      );
      await until(() => document.querySelector(".sq-toast"));
    },
  },
};

/** Interaction tests: the browser's form (no samples), and a samples core that never starts. */
export const NoSamples: Story = { args: { noSamples: true }, tags: ["no-snap"] };
export const Failing: Story = { args: { failing: true }, tags: ["no-snap"] };
export const WithSaves: Story = { args: { items: 12 }, tags: ["no-snap"] };
