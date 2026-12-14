// A card shows its own color until its picture arrives (view.grid). The shell over six saves
// whose host gives each card a picture address under the Storybook server's own origin, which the
// server does not serve: a test routes that path (`page.route`) and holds each answer. No
// baseline: its pictures are held by design.
import { App, type HostServices } from "@squurl/app";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useState } from "react";
import { storyPreferences } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hook: the story's library and its client. */
    __heldMock?: { library: MockLibrary; client: CoreClient };
  }
}

function HeldStory(): ReactElement {
  const [env] = useState(() => {
    // Six seeded saves; the seed gives each one a color.
    const library = new MockLibrary({ items: 6, seed: 7 });
    const client = createCoreClient(inProcessTransport(library.connect()));
    window.__heldMock = { library, client };
    const host: HostServices = {
      mediaUrl: (item) => `/held-thumbs/${item.id}.png`,
      preferences: storyPreferences({}),
    };
    return { client, host };
  });
  return <App client={env.client} host={env.host} />;
}

export default {
  title: "App/Held thumbnails",
  component: HeldStory,
  parameters: { layout: "fullscreen" },
  tags: ["no-snap"],
} satisfies Meta<typeof HeldStory>;

type Story = StoryObj<typeof HeldStory>;

export const Held: Story = {};
