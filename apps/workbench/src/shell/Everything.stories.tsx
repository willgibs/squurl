// Everything in a view at once, by color, by likeness or by time (packages/app/src/wall): on the museum's pictures, on many
// saves made up by the mock, and where there is nothing to go to.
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
    /** Test hook: the story's core, its client and an agent's, and the commands the app has sent. */
    __everything?: {
      library: MockLibrary;
      client: CoreClient;
      agent: CoreClient;
      asked: string[];
    };
  }
}

const FILES = new Map(museum.items.map((item) => [item.sourceUrl, item.file]));

interface Setup {
  /** That many saves made up by the mock instead of the museum's. */
  many?: number;
  /** That many of the museum's. */
  few?: number;
  order?: string;
  /** The order everything stands in. */
  wall?: "likeness" | "time";
  /** The host answers for many small pictures at once; a test stands in for it at `/small/`. */
  small?: boolean;
  /** Beside them words far wider than high, on no ground of their own. */
  marks?: boolean;
  /** Notes, and nothing with a picture. */
  notes?: boolean;
}

/** The core's tile for what is dark on nothing. */
const LIGHT_TILE = 0xf0f0ee;
const MARKS = ["Harbor Coffee Company", "Small Hours Radio", "Night Post Office"];
/** A word nine times as wide as high, cut to its last pixel, between a red end and a blue one. */
function mark(words: string): string {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [1080, 120];
  const at = canvas.getContext("2d");
  if (!at) return "";
  at.fillStyle = "#e0181e";
  at.fillRect(0, 0, 60, 120);
  at.fillStyle = "#1246e0";
  at.fillRect(1020, 0, 60, 120);
  at.fillStyle = "#111111";
  at.font = "600 84px Helvetica";
  at.textAlign = "center";
  at.fillText(words, 540, 88, 900);
  return canvas.toDataURL();
}

function EverythingStory({ many, few, order, wall, small, marks, notes }: Setup): ReactElement {
  const [env, setEnv] = useState<{ client: CoreClient; host: HostServices }>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: made once per story.
  useEffect(() => {
    const words = marks ? MARKS : [];
    const given = {
      ...museum,
      items: [
        ...museum.items.slice(0, notes ? 0 : (few ?? museum.items.length)),
        ...words.map((title, i) => ({
          file: title,
          title,
          age: 1000 + i,
          width: 1080,
          height: 120,
          collections: [],
          tags: [],
          palette: [{ color: 0x111111, share: 1000 }],
        })),
      ],
    };
    const drawn = new Map(words.map((title) => [title, mark(title)]));
    const library = new MockLibrary(
      many ? { items: many, seed: 7 } : { library: given, analysis: "manual" },
    );
    for (const row of library.tables.item.values())
      if (row.title && drawn.has(row.title)) row.color = LIGHT_TILE;
    const client = createCoreClient(inProcessTransport(library.connect()));
    const host: HostServices = {
      mediaUrl: (item, use, size) => {
        const own = item.title && drawn.get(item.title);
        if (own) return own;
        const file = item.sourceUrl && FILES.get(item.sourceUrl);
        return file ? samplePicture(file, use, size) : undefined;
      },
      ...(small ? { smallPictures: (ids, side) => `/small/${side}?ids=${ids.join()}` } : {}),
      preferences: storyPreferences({
        "grid.cardSize": '"small"',
        ...(order ? { "library.order": JSON.stringify(order) } : {}),
        ...(wall ? { "everything.order": JSON.stringify(wall) } : {}),
      }),
    };
    const inputs = [
      { kind: "note", text: "The green of old bronze, next to a warm red." },
      { kind: "url", url: "https://example.com/pigments", title: "A history of pigments" },
    ] as const;
    void client
      .call("items.add", { inputs: few ? [] : [...inputs] })
      .catch(() => {})
      .then(() => {
        const asked: string[] = [];
        const { call } = client;
        client.call = ((command, ...rest) => {
          asked.push(command);
          return call.call(client, command, ...rest);
        }) as typeof call;
        const agent = createCoreClient(
          inProcessTransport(
            library.connect({
              kind: "agent",
              name: "Claude Desktop",
              scopes: ["read", "organize"],
            }),
          ),
        );
        window.__everything = { library, client, agent, asked };
        setEnv({ client, host });
      });
  }, []);
  if (!env) return <div data-settling="" />;
  return <App client={env.client} host={env.host} initial={{}} />;
}

export default {
  title: "App/Everything",
  component: EverythingStory,
  parameters: { layout: "fullscreen" },
  // Drawn by the graphics card, whose last bits differ from Mac to Mac: looked at, not compared.
  tags: ["no-snap"],
} satisfies Meta<typeof EverythingStory>;
type Story = StoryObj<typeof EverythingStory>;

export const Museum: Story = {};
export const ByColor: Story = { args: { order: "by_color" } };
export const InLikeness: Story = { args: { wall: "likeness" } };
export const InTime: Story = { args: { wall: "time" } };
/** All of them are in the window as it is. */
export const Few: Story = { args: { few: 4 } };
/** Wide words on no ground of their own, among pictures. */
export const Marks: Story = { args: { few: 14, marks: true } };
/** Nothing here has a picture. */
export const Notes: Story = { args: { notes: true } };
/** So many that the small pictures of all come from one address. */
export const Small: Story = { args: { many: 2000, small: true } };
export const EightThousand: Story = { args: { many: 8000 } };
export const FiftyThousand: Story = { args: { many: 50_000 } };
