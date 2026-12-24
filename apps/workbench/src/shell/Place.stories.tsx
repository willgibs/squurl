// The card at the foot of the rail while the app runs from a temporary place (board R11-4, w4),
// alone, under a long list of collections, and above the note about reading pictures.
import type { TransientPlace } from "@squurl/api/types";
import { App, type HostServices } from "@squurl/app";
import "@squurl/app/styles.css";
import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyHost, storyMediaUrl } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hook: the story's library, and where `app.info` says the app runs from. */
    __placeMock?: { library: MockLibrary; setPlace(place: TransientPlace | null): void };
  }
}

interface Setup {
  /** Where the app runs from when it starts; null, a lasting place. */
  place?: TransientPlace | null;
  /** Pictures waiting to be read (100 or more shows the reading note). */
  pending?: number;
  /** Thirty collections, the list scrolled to its end. */
  longList?: boolean;
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

// Original names for the stand-in collections (the sample's six plus these make thirty).
const MORE = (
  "Packaging,Book covers,Signage,Wayfinding,Album art,Editorial,Logos,Ceramics,Textiles,Maps," +
  "Charts,Lettering,Gradients,Icons,Patterns,Facades,Furniture,Lighting,Gardens,Menus," +
  "Stamps,Tickets,Posters in the wild,Night photos"
).split(",");

function PlaceStory({
  place = "translocated",
  pending = 0,
  longList = false,
}: Setup): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary({ items: 60, seed: 3, agentAccess: true });
    library.analysis.pendingCount = () => pending;
    const client = createCoreClient(inProcessTransport(library.connect()));
    const setPlace = (p: TransientPlace | null) => {
      library.service.appInfo = {
        version: "1.0.0",
        build: "214",
        ...(p ? { transientPlace: p } : {}),
      };
    };
    setPlace(place);
    window.__placeMock = { library, setPlace };
    const host: HostServices = storyHost({ mediaUrl: storyMediaUrl }, true);
    return { client, host };
  });
  const [ready, setReady] = useState(!longList);
  const [driving, setDriving] = useState(longList);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per story.
  useEffect(() => {
    if (!longList) return;
    void (async () => {
      for (const name of MORE) await env.client.call("collections.create", { name });
      setReady(true);
      // Scrolls the list to its end once every row is drawn, and the card under it, which comes with
      // a later part and takes its room from the list; the screenshot waits for it.
      for (;;) {
        const list = document.querySelector<HTMLElement>(".sq-shell-rail-list");
        const rows = document.querySelectorAll(".sq-shell-rail-list .sq-rail-row").length;
        if (list && rows >= 32 && document.querySelector(".sq-shell-place")) {
          list.scrollTop = list.scrollHeight;
          break;
        }
        await frame();
      }
      await frame();
      setDriving(false);
    })();
  }, []);
  if (!ready) return <div data-settling="" />;
  return (
    <div style={{ display: "contents" }}>
      <App client={env.client} host={env.host} />
      {driving ? <span data-settling="" data-story-driving="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/Temporary place",
  component: PlaceStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof PlaceStory>;
type Story = StoryObj<typeof PlaceStory>;

/** R11-4 w4: the card above Hidden and Trash. */
export const Card: Story = { args: {} };
/** Thirty collections: the list scrolls to its end; the card, Hidden and Trash stay in view. */
export const CardLongList: Story = { args: { longList: true } };
/** NOT DRAWN together: the card above the note about reading pictures (R12-2, w9). */
export const CardAndReading: Story = { args: { pending: 1240 } };
/** For the interaction tests: the app starts in a lasting place, so no card. */
export const Lasting: Story = { args: { place: null }, tags: ["no-snap"] };
