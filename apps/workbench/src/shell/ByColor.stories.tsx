// The library arranged by color, on the museum pictures with the palettes the core read in them:
// families of hues, lightness turning round from one to the next, then browns, whites and blacks,
// and last what has no picture.
import { App, type HostServices } from "@squurl/app";
import { samplePicture } from "@squurl/app/sample";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import museum from "../../museum/library.json";
import { storyPreferences } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hook: the story's core and its client. */
    __byColor?: { library: MockLibrary; client: CoreClient };
  }
}

const FILES = new Map(museum.items.map((item) => [item.sourceUrl, item.file]));

interface Setup {
  /** The window's order as it was kept. */
  order?: string;
  /** Scrolled to the end, where the quiet ones and the saves without a picture are. */
  end?: boolean;
}

function ByColorStory({ order, end }: Setup): ReactElement {
  const [env, setEnv] = useState<{ client: CoreClient; host: HostServices }>();
  const [driving, setDriving] = useState(!!end);
  // biome-ignore lint/correctness/useExhaustiveDependencies: made once per story.
  useEffect(() => {
    const library = new MockLibrary({ library: museum, analysis: "manual" });
    const client = createCoreClient(inProcessTransport(library.connect()));
    const host: HostServices = {
      mediaUrl: (item, use, size) => {
        const file = item.sourceUrl && FILES.get(item.sourceUrl);
        return file ? samplePicture(file, use, size) : undefined;
      },
      preferences: storyPreferences(order ? { "library.order": JSON.stringify(order) } : {}),
    };
    void client
      .call("items.add", {
        inputs: [
          { kind: "note", text: "The green of old bronze, next to a warm red." },
          { kind: "url", url: "https://example.com/pigments", title: "A history of pigments" },
        ],
      })
      .then(() => {
        window.__byColor = { library, client };
        setEnv({ client, host });
      });
  }, []);
  useEffect(() => {
    if (!env || !end) return;
    let stop = false;
    const step = () => {
      const grid = window.__squurlShell?.grid?.controller;
      if (stop) return;
      if (!grid || grid.loading || grid.rows.count === 0) requestAnimationFrame(step);
      else {
        grid.scrollToIndex(grid.rows.count - 1);
        requestAnimationFrame(() => setDriving(false));
      }
    };
    step();
    return () => {
      stop = true;
    };
  }, [env, end]);
  if (!env) return <div data-settling="" />;
  return (
    <div style={{ display: "contents" }}>
      <App client={env.client} host={env.host} initial={{}} />
      {driving ? <span data-settling="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/By Color",
  component: ByColorStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide", "snap-width-900"],
} satisfies Meta<typeof ByColorStory>;
type Story = StoryObj<typeof ByColorStory>;

export const Museum: Story = { args: { order: "by_color" } };
export const TheQuietEnd: Story = { args: { order: "by_color", end: true } };
/** In the order it starts in; the tests change it. */
export const Newest: Story = { tags: ["no-snap"] };
