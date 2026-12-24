// Pictures with a clear ground, logos above all, everywhere the app shows one: white and black, thin
// and half clear, of two inks, with holes, with a shadow. Beside them what only has round corners or a
// hair of nothing at its edge, which is a photograph, and a few pictures of the museum's.
import { App, type HostServices, type InitialState } from "@squurl/app";
import { AnyApp, type AnyAppHost, PANEL } from "@squurl/app/any-app";
import "@squurl/app/styles.css";
import { samplePicture } from "@squurl/app/sample";
import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { type GivenBoard, MockLibrary } from "@squurl/core-mock";
import type { Meta } from "@storybook/react-vite";
import { type ReactElement, useState } from "react";
import museum from "../../museum/library.json";
import { storyHost } from "./fakeHost.ts";
import grounds from "./media/clear/grounds.json";

const MIN = 60_000;
const DAY = 1440 * MIN;
type Clear = keyof typeof grounds;

const files = import.meta.glob<string>("./media/clear/*.png", {
  eager: true,
  import: "default",
  query: "?url",
});
/** Each by the core's number for it. A test in Swift holds `grounds.json` to the core's rule. */
const TILES = { light: 0xf0f0ee, dark: 0x2c2c2e, gray: 0x808080 } as const;

/** Its size in px, and its colors, the strongest first. */
const CLEAR: Record<Clear, [w: number, h: number, ...colors: number[]]> = {
  "logo-white": [640, 360, 0xffffff],
  "logo-black": [640, 360, 0x0b0b0c],
  "logo-blue": [640, 360, 0x1f4fff],
  "logo-orange-white": [640, 360, 0xffffff, 0xff6a2b],
  "logo-navy-white": [640, 360, 0xffffff, 0x101c46],
  "logo-yellow": [640, 360, 0xffd91a],
  "icon-line-black": [512, 512, 0x111111],
  "icon-line-white": [512, 512, 0xffffff],
  "logo-gray-half": [640, 360, 0x808080],
  "badge-holes": [480, 480, 0x0f8a5f],
  "window-shadow": [820, 600, 0xfefefe, 0xf2b38c, 0x7d93c8],
  "cutout-vase": [252, 372, 0xf6efe4, 0xa89c8b, 0x5f7fae],
  "photo-hair-edge": [300, 200, 0x9e826d],
  "photo-round-corners": [300, 200, 0x9e826d],
  "app-icon": [512, 512, 0xff6a2b, 0xffffff],
};
const NAMES = Object.keys(CLEAR) as Clear[];
const LOGOS = NAMES.filter((n) => n.startsWith("logo"));
const PAGE = "Nolu, a mark and its word";
const BESIDE = ["met-37193", "aic-130521", "cma-129201", "cma-171561", "met-433565", "aic-79763"];

const BOARDS: GivenBoard[] = [
  {
    name: "Marks",
    age: DAY,
    blocks: [
      { layout: "rows", at: { x: 0, y: 0 }, pictures: NAMES },
      {
        layout: "rows",
        at: { x: 0, y: 1500 },
        pictures: ["logo-white", "logo-black", "logo-orange-white"],
        frame: "In a frame",
      },
    ],
  },
  {
    name: "Three logos",
    age: 2 * DAY,
    blocks: [
      { layout: "rows", at: { x: 0, y: 0 }, pictures: ["logo-white", "logo-black", "logo-blue"] },
    ],
  },
];

function libraryOf(old: boolean): MockLibrary {
  const age = (i: number) => (old ? (90 + 7 * i) * DAY : (i + 1) * MIN);
  const known = new Map(museum.items.map((i) => [i.file, i]));
  const library = new MockLibrary({
    library: {
      collections: [
        { name: "Logos" },
        { name: "White logo" },
        { name: "Black logo" },
        { name: "Blue logo" },
        { name: "Icons and the rest" },
      ],
      items: [
        ...NAMES.map((name, i) => {
          const [width, height, ...colors] = CLEAR[name];
          return {
            file: name,
            title: name,
            age: age(i),
            width,
            height,
            collections: [
              LOGOS.includes(name) ? "Logos" : "Icons and the rest",
              ...["White", "Black", "Blue"].flatMap((c) =>
                name === `logo-${c.toLowerCase()}` ? [`${c} logo`] : [],
              ),
            ],
            tags: ["logo"],
            palette: colors.map((color, n) => ({
              color,
              share: Math.round(n === 0 ? 1000 - 200 * (colors.length - 1) : 200),
            })),
          };
        }),
        { file: "page", title: PAGE, age: age(20), width: 640, height: 360, collections: [] },
        ...BESIDE.flatMap((file, i) => {
          const picture = known.get(file);
          return picture ? [{ ...picture, collections: [], age: age(21 + i) }] : [];
        }),
      ],
      boards: BOARDS,
    },
  });
  // As the core answers: the tile of what has one, else the color it has from far away.
  for (const row of library.tables.item.values()) {
    const ground = row.title === PAGE ? "dark" : grounds[row.title as Clear];
    if (ground) row.color = TILES[ground as keyof typeof TILES];
    if (row.title === PAGE) Object.assign(row, { kind: "url", url: "https://nolu.example/" });
  }
  return library;
}

const FILES = new Map(museum.items.map((i) => [i.sourceUrl, i.file]));
const mediaUrl: HostServices["mediaUrl"] = (item, use, size) => {
  const name = item.title === PAGE ? "logo-white" : item.title;
  const clear = files[`./media/clear/${name}.png`];
  if (clear) return use === "play" ? undefined : clear;
  const file = FILES.get(item.sourceUrl ?? "");
  return file === undefined ? undefined : samplePicture(file, use, size);
};

interface Setup {
  initial?: InitialState;
  /** Every save was added long enough ago for Rediscover. */
  old?: boolean;
}

function ClearGroundsStory({ initial, old = false }: Setup): ReactElement {
  const [env] = useState(() => {
    const client = createCoreClient(inProcessTransport(libraryOf(old).connect()));
    return { client, host: storyHost({ mediaUrl }, true) };
  });
  return <App client={env.client} host={env.host} {...(initial ? { initial } : {})} />;
}

/** The panel over another app, on a plain ground of its own: here the window is not behind it. */
function PanelStory(): ReactElement {
  const [env] = useState(() => {
    const nothing = async () => {};
    const host: AnyAppHost = {
      mediaUrl,
      copyText: nothing,
      copyPicture: nothing,
      dragOut: async () => "copy",
      preferences: async () => ({}),
      onOpen: (open) => {
        const soon = requestAnimationFrame(open);
        return () => cancelAnimationFrame(soon);
      },
      takesKeys: () => {},
      setHeight: nothing,
      drawn: () => {},
      close: () => {},
      copied: () => {},
      show: () => {},
    };
    return { client: createCoreClient(inProcessTransport(libraryOf(false).connect())), host };
  });
  return (
    <div style={{ ...PANEL, position: "relative", background: "var(--sq-surface-raised)" }}>
      <AnyApp client={env.client} host={env.host} />
    </div>
  );
}

export default {
  title: "App/Clear grounds",
  component: ClearGroundsStory,
  parameters: { layout: "fullscreen" },
  tags: ["no-snap"],
} satisfies Meta<typeof ClearGroundsStory>;
export const Library = { args: {} };
export const Inbox = { args: { initial: { view: "inbox" as const } } };
export const Old = { args: { old: true } };
export const Panel = { render: () => <PanelStory /> };
