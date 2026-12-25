// The first days of a library: what its page says while it holds one, a few or nearly enough items.
import { App, type HostServices } from "@squurl/app";
import "@squurl/app/styles.css";
import { samplePicture } from "@squurl/app/sample";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import museum from "../../museum/library.json";
import { storyHost } from "./fakeHost.ts";

declare global {
  interface Window {
    /** The library's client, and the window drawn anew on it, as closing and opening it does. */
    __firstDays?: { client: CoreClient; again(): void };
  }
}

const FILES = new Map(museum.items.map((i) => [i.sourceUrl, i.file]));
const mediaUrl: HostServices["mediaUrl"] = (item, use, size) => {
  const file = FILES.get(item.sourceUrl ?? "");
  return file === undefined ? undefined : samplePicture(file, use, size);
};
const FIRST = ["met-708072", "met-37193", "cma-83459", "aic-67194", "aic-79763", "met-670804"];

function FirstDaysStory({ saves }: { saves: number }): ReactElement {
  const [env] = useState(() => {
    const first = FIRST.flatMap((f) => museum.items.filter((i) => i.file === f));
    const rest = museum.items.filter((i) => !FIRST.includes(i.file));
    const items = [...first, ...rest].slice(0, saves);
    const library = new MockLibrary({
      library: {
        collections: [],
        items: items.map((i, n) => ({ ...i, age: n * 60_000, collections: [] })),
      },
    });
    return {
      client: createCoreClient(inProcessTransport(library.connect())),
      host: storyHost({ mediaUrl }, true),
    };
  });
  const [mount, setMount] = useState(0);
  useEffect(() => {
    window.__firstDays = { client: env.client, again: () => setMount((n) => n + 1) };
  }, [env]);
  return <App key={mount} client={env.client} host={env.host} />;
}

export default {
  title: "App/First Days",
  component: FirstDaysStory,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof FirstDaysStory>;
type Story = StoryObj<typeof FirstDaysStory>;

export const One: Story = {
  args: { saves: 1 },
  tags: ["snap-wide", "snap-width-720", "snap-height-500"],
};
/** Tall pictures: the ways in begin past the window's foot. */
export const Five: Story = { args: { saves: 5 }, tags: ["no-snap"] };
export const Eleven: Story = { args: { saves: 11 }, tags: ["no-snap"] };
