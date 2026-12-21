// The notes at the rail's foot (lane RS1): the update or the temporary place at the very foot,
// the reading note above it, then Hidden and Trash, over a list of 40 collections with one long
// name. At the window's default height and at its smallest (720 by 500).
import type { TransientPlace } from "@squurl/api/types";
import { App, type UpdateState } from "@squurl/app";
import "@squurl/app/styles.css";
import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyHost, storyMediaUrl } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hook: the story's library; reports pictures waiting to be read. */
    __footMock?: {
      library: MockLibrary;
      setPending(n: number): void;
      setPlace(place: TransientPlace | null): void;
    };
  }
}

interface Setup {
  update?: boolean;
  place?: boolean;
  /** Pictures waiting to be read (100 or more shows the reading note). */
  pending?: number;
  /** Only a few collections: the list fits and no hairline shows. */
  short?: boolean;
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
const IDLE: UpdateState = { ...READY, phase: "idle", available: null };

// Original names; with the sample's six they make forty, one of them long.
const MORE = (
  "Packaging,Book covers,Signage,Wayfinding,Album art,Editorial,Logos,Ceramics,Textiles,Maps," +
  "Charts,Lettering,Gradients,Icons,Patterns,Facades,Furniture,Lighting,Gardens,Menus," +
  "Stamps,Tickets,Posters in the wild,Night photos,Bridges,Staircases,Ironwork,Tiles,Shopfronts," +
  "Neon,Odd chairs,Wrapping paper,Field guides,Reference for the autumn exhibition catalog and its long captions"
).split(",");

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

function RailFootStory({
  update = false,
  place = false,
  pending = 0,
  short = false,
}: Setup): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary({ items: 60, seed: 3, agentAccess: true });
    let waiting = pending;
    library.analysis.pendingCount = () => waiting;
    const client = createCoreClient(inProcessTransport(library.connect()));
    const setPlace = (p: TransientPlace | null) => {
      library.service.appInfo = {
        version: "1.0.0",
        build: "214",
        ...(p ? { transientPlace: p } : {}),
      };
    };
    setPlace(place ? "translocated" : null);
    window.__footMock = {
      library,
      setPlace,
      setPending(n) {
        waiting = n;
        library.emit({
          event: "analysis.ready",
          at: new Date().toISOString(),
          itemIds: [],
          truncated: true,
        });
      },
    };
    const host = storyHost({ mediaUrl: storyMediaUrl }, true, {}, update ? READY : IDLE);
    return { client, host };
  });
  const [ready, setReady] = useState(short);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per story.
  useEffect(() => {
    if (short) return;
    void (async () => {
      for (const name of MORE) await env.client.call("collections.create", { name });
      await frame();
      setReady(true);
    })();
  }, []);
  if (!ready) return <div data-settling="" />;
  return <App client={env.client} host={env.host} />;
}

export default {
  title: "App/Rail foot",
  component: RailFootStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof RailFootStory>;
type Story = StoryObj<typeof RailFootStory>;

const SMALL = ["snap-width-720", "snap-height-500"];

/** No note: Hidden and Trash, and the hairline above them while the list runs on. */
export const None: Story = { args: {} };
export const NoneSmall: Story = { args: {}, tags: SMALL };
/** The note that passes, alone. */
export const Reading: Story = { args: { pending: 1240 } };
export const ReadingSmall: Story = { args: { pending: 1240 }, tags: SMALL };
/** Reading above the update. */
export const UpdateAndReading: Story = { args: { update: true, pending: 1240 } };
export const UpdateAndReadingSmall: Story = {
  args: { update: true, pending: 1240 },
  tags: SMALL,
};
/** Reading above the temporary place. */
export const PlaceAndReading: Story = { args: { place: true, pending: 1240 } };
export const PlaceAndReadingSmall: Story = {
  args: { place: true, pending: 1240 },
  tags: SMALL,
};
/** Shorter than the window goes (640 by 420): the reading note folds to its first line and bar. */
export const PlaceAndReadingFolded: Story = {
  args: { place: true, pending: 1240 },
  tags: ["snap-width-640", "snap-height-420"],
};
/** NOT REACHABLE in the app (an app in a temporary place does not update); drawn to show the
 * stack holds. */
export const AllThree: Story = { args: { update: true, place: true, pending: 1240 } };
export const AllThreeSmall: Story = {
  args: { update: true, place: true, pending: 1240 },
  tags: SMALL,
};
/** A short list: no hairline. For the interaction tests. */
export const ShortList: Story = {
  args: { short: true, pending: 1240 },
  tags: ["no-snap"],
};
