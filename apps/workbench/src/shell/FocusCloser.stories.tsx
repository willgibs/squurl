// The focused view, looking closer (round 10, boards R10-1 and R10-4): zoom, the corner
// overview, next and previous, the controls at rest, and tall, wide and tiny items. Every picture
// is drawn here in code (SVG, and one 32 px icon on a canvas); no image file is used.
import { App, type HostServices } from "@squurl/app";
import "@squurl/app/styles.css";
import type { Item } from "@squurl/api/types";
import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";

declare global {
  interface Window {
    /** Test hook: each place the window buttons' centers were asked for (`setWindowButtons`). */
    __windowButtons?: (number | null)[];
  }
}

const svg = (w: number, h: number, body: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`,
  )}`;

function poster(): string {
  let dots = "";
  for (let y = 0; y < 13; y++)
    for (let x = 0; x < 9; x++)
      dots += `<circle cx="${250 + x * 90}" cy="${330 + y * 90}" r="9" fill="#9FB0E8"/>`;
  return svg(
    1600,
    2000,
    `<rect width="1600" height="2000" fill="#EFE7DA"/><rect x="200" y="260" width="840" height="1240" fill="#2F43A6"/>${dots}` +
      `<circle cx="620" cy="760" r="300" fill="#EE5B2B"/><path d="M620 460a300 300 0 0 1 0 600z" fill="#D2481E"/>` +
      `<rect x="300" y="1300" width="620" height="40" fill="#F6F1E8"/><rect x="300" y="1380" width="420" height="40" fill="#F6F1E8"/>` +
      `<rect x="1120" y="260" width="300" height="70" fill="#1F2A44"/><rect x="1120" y="360" width="220" height="70" fill="#1F2A44"/>` +
      [0, 1, 2, 3, 4, 5]
        .map(
          (i) =>
            `<rect x="1120" y="${520 + i * 50}" width="${280 - (i % 3) * 40}" height="16" fill="#B9AE9C"/>`,
        )
        .join("") +
      `<rect x="1120" y="980" width="300" height="520" fill="#1F2A44"/><circle cx="1270" cy="1240" r="100" fill="none" stroke="#EFE7DA" stroke-width="18"/>` +
      `<rect x="200" y="1600" width="560" height="260" fill="#D8C49E"/><rect x="820" y="1600" width="600" height="260" fill="#8EA59B"/>`,
  );
}

// High contrast everywhere: black and white bands, and saturated squares, for the glass check.
function busy(): string {
  let body = `<rect width="1600" height="1200" fill="#FFFFFF"/>`;
  for (let i = -1200; i < 1600; i += 40)
    body += `<path d="M${i} 0l1200 1200h20L${i + 20} 0z" fill="#0B0B0B"/>`;
  const colors = ["#E8202A", "#1D4ED8", "#FACC15", "#16A34A", "#0B0B0B", "#FFFFFF"];
  for (let y = 0; y < 6; y++)
    for (let x = 0; x < 8; x++)
      if ((x + y) % 2 === 0)
        body += `<rect x="${x * 200 + 40}" y="${y * 200 + 40}" width="120" height="120" fill="${colors[(x * 3 + y) % 6]}"/>`;
  return svg(1600, 1200, body);
}

function page(): string {
  const bands = [
    "#C2456B",
    "#F4F1EA",
    "#E9C46A",
    "#2E6B2E",
    "#7A3FA0",
    "#DADAD6",
    "#2E45A8",
    "#EE5B2B",
    "#1C9B4B",
    "#6B1C3A",
  ];
  let body = `<rect width="1170" height="7800" fill="#F4F1EA"/><rect width="1170" height="220" fill="#FFFFFF"/>`;
  body += `<rect x="80" y="80" width="300" height="60" rx="8" fill="#1C1C1E"/><rect x="900" y="88" width="190" height="44" rx="22" fill="#C2456B"/>`;
  bands.forEach((c, i) => {
    const y = 220 + i * 750;
    body += `<rect y="${y}" width="1170" height="660" fill="${c}"/>`;
    body += `<rect x="90" y="${y + 420}" width="${700 - (i % 3) * 120}" height="60" rx="8" fill="#FFFFFF" opacity="0.9"/>`;
    body += `<rect x="90" y="${y + 520}" width="320" height="90" rx="45" fill="#1C1C1E"/>`;
  });
  return svg(1170, 7800, body);
}

function panorama(): string {
  return svg(
    6000,
    1000,
    `<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F6C9A0"/><stop offset="1" stop-color="#9DB8D6"/></linearGradient></defs>` +
      `<rect width="6000" height="1000" fill="url(#s)"/>` +
      `<path d="M0 700L600 380 1100 640 1700 300 2300 620 2900 350 3500 660 4100 280 4700 600 5300 360 6000 640V1000H0z" fill="#56708F"/>` +
      `<path d="M0 820L800 600 1500 780 2200 560 3000 800 3800 600 4600 790 5400 580 6000 760V1000H0z" fill="#2F4660"/>`,
  );
}

/** Streets around a harbor, as somebody scans a map: too many pixels to be shown at their own size. */
function map(): string {
  const [w, h] = [14_000, 10_000];
  let body = `<rect width="${w}" height="${h}" fill="#EFE9DC"/>`;
  for (let y = 0; y < 13; y++)
    for (let x = 0; x < 18; x++) {
      const [wide, tall] = [560 + ((x * 7 + y * 3) % 4) * 40, 520 + ((x + y * 5) % 3) * 60];
      const fill = ["#D9CFB9", "#E2D9C6", "#CFC4AC", "#B9CDA8"][(x * 5 + y * 11) % 4];
      body += `<rect x="${x * 780 + 60}" y="${y * 770 + 60}" width="${wide}" height="${tall}" fill="${fill}"/>`;
    }
  body += `<path d="M0 6400C3000 5600 4600 7800 7400 7000S11600 5200 14000 6100V10000H0z" fill="#9DBBCB"/>`;
  body += `<path d="M9200 0L4300 10000" stroke="#F8F4EA" stroke-width="260"/>`;
  body += `<path d="M0 2900L14000 4300" stroke="#F8F4EA" stroke-width="200"/>`;
  return svg(w, h, body);
}

// A 32 px tree, pixel by pixel.
const TREE = [
  "..........GGGGGGGGGG............",
  "........GGGGGGGGGGGGGG..........",
  "......GGGLLLLGGGGGGGGGGG........",
  ".....GGGLLLLGGGGGGGGGGGGG.......",
  "....GGGLLLGGGGGGGGGGGGGGGG......",
  "....GGLLLGGGGGGGGGGGGGGGGGG.....",
  "...GGGLLGGGGGGGGGGGGGGGGGGGG....",
  "...GGGGGGGGGGGGGGGGGGGGGGGGG....",
  "..GGGGGGGGGGGGGGGGGGGGGGGGGGG...",
  "..GGGGGGGGGGGGGGGGGGGGGGGDDGG...",
  "..GGGGGGGGGGGGGGGGGGGGGGGDDGG...",
  "..GGGGGGGGGGGGGGGGGGGGGGDDGGG...",
  "...GGGGGGGGGGGGGGGGGGGGDDGGG....",
  "...GGGGGGGGGGGGGGGGGGDDDGGGG....",
  "....GGGGGGGGGGGGGGGDDDGGGGG.....",
  ".....GGGGGGGGGGGDDDDGGGGGG......",
  "......GGGGGGGGGGGGGGGGGG........",
  "........GGGGGGGGGGGGGG..........",
  "...........BBBBBBB..............",
  "...........BBBBBBB..............",
  "...........BBBBBBB..............",
  "..........BBBBBBBBB.............",
  ".........BBBBBBBBBBB............",
];
function icon(): string {
  const c = document.createElement("canvas");
  c.width = 32;
  c.height = 32;
  const g = c.getContext("2d");
  if (!g) return "";
  const fill: Record<string, string> = { G: "#2F9E6B", L: "#9BE3B8", D: "#1D6B47", B: "#7A5230" };
  TREE.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      const f = fill[ch];
      if (!f) return;
      g.fillStyle = f;
      g.fillRect(x, y + 5, 1, 1);
    });
  });
  return c.toDataURL("image/png");
}

/** A PNG header alone: enough for the library to know the item's size. */
function sized(w: number, h: number): string {
  const b = new Uint8Array(24);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return btoa(String.fromCharCode(...b));
}

const PICTURES = {
  "Harbor poster": { w: 1600, h: 2000, draw: poster },
  "Stripes and squares": { w: 1600, h: 1200, draw: busy },
  "Shop home, full page": { w: 1170, h: 7800, draw: page },
  "Valley panorama": { w: 6000, h: 1000, draw: panorama },
  "Tree icon": { w: 32, h: 32, draw: icon },
} as const;
/** Only in the Unsized story: an item whose size the library does not know (0 by 0). */
const UNSIZED = { "No stated size": { w: 0, h: 0, draw: poster } } as const;
/** Only in the story of one that is not shown at 100%. */
const LARGE = { "Harbor map": { w: 14_000, h: 10_000, draw: map } } as const;
const ALL = { ...PICTURES, ...UNSIZED, ...LARGE };
type Title = keyof typeof ALL;
const picture = (t: Title) => ALL[t];

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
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
const card = (title: string) =>
  [...document.querySelectorAll<HTMLElement>(".sq-grid [role='option']")].find((c) =>
    (c.getAttribute("aria-label") ?? c.textContent ?? "").includes(title),
  );
const animationsDone = () => Promise.allSettled(document.getAnimations().map((a) => a.finished));

function key(k: string, meta = false): void {
  const t = document.activeElement ?? document.body;
  t.dispatchEvent(
    new KeyboardEvent("keydown", { key: k, metaKey: meta, bubbles: true, cancelable: true }),
  );
}
function move(x: number, y: number): void {
  window.dispatchEvent(new PointerEvent("pointermove", { clientX: x, clientY: y, bubbles: true }));
}

export type Show = "fit" | "rest" | "zoomed" | "between" | "edge" | "open" | "plain" | "why";

interface Setup {
  item: Title;
  show: Show;
  unsized?: boolean;
  large?: boolean;
  /** The Inspector's button pressed: hidden in a wide window, shown in a narrow one. */
  toggle?: boolean;
  /** The picture saved under a long title, with twelve tags. */
  long?: boolean;
  /** The Mac app's host: it draws its window buttons at the top left and moves them on asking. */
  windowControls?: boolean;
}

// Invented for Squurl: a title that wraps in the Inspector's label, and twelve tags.
const LONG_TITLE =
  "Stripes and squares, a test card for a print run of festival posters, kept for its color blocks and its rhythm";
const TWELVE_TAGS = [
  "pattern",
  "geometry",
  "stripes",
  "print",
  "color blocks",
  "rhythm",
  "festival",
  "poster",
  "test card",
  "references",
  "spring identity",
  "grid systems",
];

// The pointer keeps moving where the story says (the controls stay), as a hand on a trackpad would.
let keepAwake: ReturnType<typeof setInterval> | undefined;

async function drive({ item, show, toggle, long }: Setup): Promise<void> {
  await until(settled);
  const c = await until(() => card(long ? LONG_TITLE : item));
  await until(() => window.__squurlShell?.grid?.controller.record(0));
  c.focus();
  c.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await until(() => document.querySelector(".sq-focus-controls"));
  await animationsDone();
  if (toggle) {
    (
      await until(() => document.querySelector<HTMLElement>(".sq-focus-corner [aria-controls]"))
    ).click();
    await frame();
    await animationsDone();
  }
  const stageW = window.innerWidth - 304;
  let at = { x: stageW / 2, y: window.innerHeight / 2 };
  if (show === "zoomed") key("1", true);
  if (show === "why") {
    // As close as it comes, and then closer still.
    for (let i = 0; i < 6; i++) key("=", true);
    await animationsDone();
    key("1", true);
    await until(() => document.querySelector(".sq-focus-full button"));
  }
  if (show === "between") {
    key("=", true);
    await frame();
    document.querySelector<HTMLElement>(".sq-focus-seg[data-on]")?.click();
    await until(() => document.querySelector("[role='menuitem']"));
  }
  // The poster is the last item: the arrow back, near the left edge.
  if (show === "edge") at = { x: 40, y: window.innerHeight / 2 + 60 };
  if (show === "rest") {
    await wait(2400);
  } else if (show !== "plain") {
    move(at.x, at.y);
    keepAwake = setInterval(() => move(at.x, at.y), 500);
  }
  await frame();
  await animationsDone();
}

function FocusStory(setup: Setup): ReactElement {
  const [{ client, host }] = useState(() => {
    const library = new MockLibrary({ items: 0, seed: 5 });
    const urls = new Map<string, string>();
    const buttons: (number | null)[] = [];
    if (setup.windowControls) window.__windowButtons = buttons;
    const host: HostServices = {
      ...(setup.large
        ? {
            openFile: async () => document.body.setAttribute("data-opened-elsewhere", ""),
            defaultApp: async () => "Preview",
          }
        : {}),
      ...(setup.windowControls
        ? { windowControls: true, setWindowButtons: (y: number | null) => void buttons.push(y) }
        : {}),
      mediaUrl: (it: Item) => {
        const title = (it.title === LONG_TITLE ? "Stripes and squares" : (it.title ?? "")) as Title;
        if (!(title in ALL)) return undefined;
        const p = picture(title);
        if (!urls.has(title)) urls.set(title, p.draw());
        return urls.get(title);
      },
    };
    return { host, client: createCoreClient(inProcessTransport(library.connect())) };
  });
  const [ready, setReady] = useState(false);
  const [driving, setDriving] = useState(true);
  useEffect(() => {
    void client
      .call("items.add", {
        inputs: [
          ...(Object.keys(PICTURES) as Title[]),
          ...(setup.unsized ? (Object.keys(UNSIZED) as Title[]) : []),
          ...(setup.large ? (Object.keys(LARGE) as Title[]) : []),
        ].map((title) => ({
          kind: "data" as const,
          mime: "image/png",
          base64: sized(picture(title).w, picture(title).h),
          title: setup.long && title === "Stripes and squares" ? LONG_TITLE : title,
        })),
      })
      .then(async (added) => {
        if (setup.long) {
          const ids = added.outcomes.flatMap((r) => ("id" in r ? [r.id] : []));
          const row = ids[Object.keys(PICTURES).indexOf("Stripes and squares")];
          for (const name of TWELVE_TAGS) {
            if (row) await client.call("tags.add", { name, itemIds: [row] });
          }
        }
        setReady(true);
      });
  }, [client, setup.unsized, setup.large, setup.long]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per story.
  useEffect(() => {
    if (ready)
      void drive(setup)
        .then(frame)
        .then(() => setDriving(false));
    return () => clearInterval(keepAwake);
  }, [ready]);
  if (!ready) return <div data-settling="" />;
  return (
    <div style={{ display: "contents" }}>
      <App client={client} host={host} initial={{ view: "all" }} />
      {driving ? <span data-settling="" data-story-driving="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/Focused view",
  component: FocusStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof FocusStory>;
type Story = StoryObj<typeof FocusStory>;

/** In the Mac app (its window buttons not drawn here): the counter starts after the buttons. */
export const FocusedWithWindowControls: Story = {
  args: { item: "Harbor poster", show: "fit", windowControls: true },
};
/** At Fit, with the counter and the zoom capsule (R10-1 w1). */
export const AtFit: Story = { args: { item: "Harbor poster", show: "fit" } };
/** Two seconds after the pointer stops: the item, the Inspector and the way out (R10-1 w3). */
export const AtRest: Story = {
  args: { item: "Harbor poster", show: "rest" },
  tags: ["snap-controls-receded"],
};
/** 100%, edge to edge under the Inspector and its glass, with the corner overview (R10-1 w4). */
export const Zoomed: Story = { args: { item: "Harbor poster", show: "zoomed" } };
/** In between: the readout and its menu (R10-1 w6). */
export const InBetween: Story = { args: { item: "Harbor poster", show: "between" } };
/** The pointer near the stage's left edge: the previous arrow (R10-1 w1 draws the next one). */
export const EdgeArrow: Story = { args: { item: "Harbor poster", show: "edge" } };
/** A tall page opens at the width that fits, from its top (R10-4 w2). */
export const Tall: Story = { args: { item: "Shop home, full page", show: "open" } };
/** A 32 px icon at 800%, sharp pixels and a hairline (R10-4 w4). */
export const Tiny: Story = { args: { item: "Tree icon", show: "open" } };
/** A wide panorama at Fit (R10-4 w3). */
export const Wide: Story = { args: { item: "Valley panorama", show: "open" } };
/** A busy, high-contrast picture at 100% under the Inspector's glass (the glass check). */
export const BusyUnderGlass: Story = { args: { item: "Stripes and squares", show: "zoomed" } };
/** More pixels than a window may hold: it stops at half its size, and 100% says why. */
export const TooLargeForFull: Story = {
  args: { item: "Harbor map", show: "why", large: true },
};
/** The same in a narrow window. */
export const TooLargeForFullNarrow: Story = {
  args: { item: "Harbor map", show: "why", large: true },
  tags: ["snap-width-720"],
};
/** The Inspector hidden by its button: the picture has its room, its name on a line under it. */
export const Hidden: Story = {
  args: { item: "Stripes and squares", show: "open", toggle: true },
};
/** Under 832 the Inspector steps aside on its own, and the picture takes the view. */
export const NarrowHidden: Story = {
  args: { item: "Stripes and squares", show: "open" },
  tags: ["snap-width-720"],
};

export const NarrowHidden831: Story = {
  args: { item: "Stripes and squares", show: "open" },
  tags: ["snap-width-831"],
};

/** Asked for in a narrow window, it takes its room beside the picture there too. */
export const NarrowShown: Story = {
  args: { item: "Stripes and squares", show: "open", toggle: true },
  tags: ["snap-width-720"],
};

export const NarrowShown831: Story = {
  args: { item: "Stripes and squares", show: "open", toggle: true },
  tags: ["snap-width-831"],
};

/** A long title and twelve tags, the window at its smallest: the label scrolls and fades. */
export const NarrowShownLong: Story = {
  args: { item: "Stripes and squares", show: "open", toggle: true, long: true },
  tags: ["snap-width-720", "snap-height-500"],
};
/** For interaction tests: an item with no stated size fills the stage at Fit, as before. */
export const Unsized: Story = {
  args: { item: "No stated size", show: "plain", unsized: true },
  tags: ["no-snap"],
};
/** For interaction tests: open, controls awake, nothing else. */
export const Playground: Story = {
  args: { item: "Harbor poster", show: "plain" },
  tags: ["no-snap"],
};
