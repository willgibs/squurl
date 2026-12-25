// Details: the parts of a picture somebody pointed at, on every kind of picture that can have them.
// A poster with four, a dark dial with two, one with fifty, a very wide and a very tall picture, a
// clear logo, an icon of a few pixels, a PDF, a saved page whose picture was taken away, a video whose
// detail an agent made. The pictures are drawn here in code, but for the logo and the clips.
import { App, type HostServices, type PageAsk } from "@squurl/app";
import "@squurl/app/styles.css";
import type { DetailPlace, Item, ItemID } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyHost } from "./fakeHost.ts";
import { leavable } from "./leavable.ts";
import bounce from "./media/bounce.gif?url";
import logo from "./media/clear/logo-white.png?url";
import dusk from "./media/dusk.mp4?url";
import duskStill from "./media/dusk.png?url";

declare global {
  interface Window {
    /** Test hook: other pictures by title, set before the story opens. One for `focus` alone is the
     * opened picture's, which takes the place of the card's once it has come. */
    __pointedPictures?: Record<string, string | { focus: string }>;
    /** Test hook: the window's own client, an agent's, and the saves by title. */
    __pointed?: { client: CoreClient; agent: CoreClient; ids: Record<string, ItemID> };
  }
}

const svg = (w: number, h: number, body: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`,
  )}`;

const POSTER = svg(
  1846,
  2400,
  `<rect width="1846" height="2400" fill="#EFD9B4"/><circle cx="980" cy="1390" r="900" fill="#1F5B3C"/>` +
    `<circle cx="920" cy="1400" r="520" fill="#C98A2B"/><circle cx="920" cy="1400" r="470" fill="#E9CFA6"/>` +
    `<circle cx="900" cy="1440" r="330" fill="#3B2412"/><circle cx="880" cy="1500" r="60" fill="#F3CF98"/>` +
    `<rect x="80" y="130" width="1560" height="480" rx="30" fill="#0E3426"/><rect x="455" y="125" width="110" height="110" fill="#0E3426"/>` +
    `<rect x="85" y="2130" width="450" height="70" fill="#0E3426"/><rect x="85" y="2240" width="290" height="70" fill="#0E3426"/>` +
    [0, 1, 2]
      .map((i) => `<rect x="1390" y="${2190 + i * 45}" width="370" height="20" fill="#0E3426"/>`)
      .join(""),
);
const DIAL = svg(
  1500,
  1800,
  `<rect width="1500" height="1800" fill="#05070A"/><ellipse cx="750" cy="900" rx="860" ry="700" fill="#0D5B48"/>` +
    `<circle cx="640" cy="1290" r="300" fill="#07110F" stroke="#D5DDDA" stroke-width="14"/><path d="M500 1410L700 1250" stroke="#E8662B" stroke-width="22"/>` +
    `<rect x="600" y="560" width="290" height="60" fill="#D5DDDA"/><rect x="660" y="640" width="170" height="22" fill="#D5DDDA"/>`,
);
const WIDE = svg(
  8000,
  640,
  Array.from(
    { length: 40 },
    (_, i) =>
      `<rect x="${i * 200}" width="200" height="640" fill="hsl(${i * 9} 45% ${30 + (i % 5) * 12}%)"/>`,
  ).join(""),
);
const TALL = svg(
  900,
  7200,
  Array.from(
    { length: 24 },
    (_, i) =>
      `<rect y="${i * 300}" width="900" height="300" fill="hsl(${200 + i * 6} 35% ${88 - (i % 6) * 13}%)"/><rect x="80" y="${i * 300 + 120}" width="${300 + (i % 4) * 120}" height="40" fill="#1C1C1E"/>`,
  ).join(""),
);
const ICON = svg(
  32,
  32,
  `<rect width="32" height="32" fill="#2F43A6"/><rect x="6" y="6" width="8" height="8" fill="#EE5B2B"/><rect x="18" y="18" width="8" height="8" fill="#EFE7DA"/>`,
);
const PAGE = svg(
  1280,
  800,
  `<rect width="1280" height="800" fill="#FFFFFF"/><rect width="1280" height="70" fill="#101C46"/><rect x="80" y="180" width="560" height="60" fill="#101C46"/><rect x="80" y="280" width="420" height="24" fill="#9AA0B5"/><rect x="760" y="160" width="440" height="480" rx="24" fill="#F2B38C"/>`,
);

const sheet = (n: number, w: number, h: number) =>
  `<rect width="${w}" height="${h}" fill="${n % 2 ? "#F6F1E6" : "#FFFFFF"}"/><text x="60" y="300" font-family="Georgia" font-size="260" fill="#9C3B2A">${n}</text>` +
  Array.from(
    { length: 14 },
    (_, i) =>
      `<rect x="60" y="${360 + i * 28}" width="${i % 5 === 4 ? 260 : 480}" height="9" fill="#3A3936"/>`,
  ).join("");
const PAGES = Array.from({ length: 5 }, () => ({ width: 612, height: 792 }));
function pageOf(n: number, ask: PageAsk): string {
  const { width: w, height: h } = PAGES[n - 1] ?? { width: 612, height: 792 };
  const [box, W, H] =
    "width" in ask
      ? [`0 0 ${w} ${h}`, ask.width, Math.round((ask.width * h) / w)]
      : [[ask.x, ask.y, ask.w, ask.h].map((v) => (v * 1000) / ask.scale).join(" "), ask.w, ask.h];
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="${W}" height="${H}">${sheet(n, w, h)}</svg>`,
  )}`;
}

interface Given {
  place: DetailPlace;
  words?: string;
  agent?: boolean;
}
const at = (
  x: number,
  y: number,
  width: number,
  height: number,
  words?: string,
  more: Partial<DetailPlace> & { agent?: boolean } = {},
): Given => {
  const { agent, ...place } = more;
  return {
    place: { x, y, width, height, ...place },
    ...(words ? { words } : {}),
    ...(agent ? { agent } : {}),
  };
};

const LONG =
  "The tracking on the small caps opens up as the size goes down, about 12 units at each step, and the figures are old style there while the headline keeps lining ones. Try the same on the price list, where the numbers shout.";
const FIFTY = Array.from({ length: 50 }, (_, i) => {
  const c = i % 7;
  const r = Math.floor(i / 7);
  const w = 0.05 + ((i * 37) % 9) / 100;
  const h = 0.03 + ((i * 53) % 8) / 100;
  const words = ["Handrail, end cap", "The seam", "Shadow under the tread"][i % 3];
  return at(
    Math.min(0.98 - w, 0.03 + c * 0.137 + ((i * 29) % 5) / 100),
    Math.min(0.98 - h, 0.03 + r * 0.12 + ((i * 17) % 5) / 100),
    w,
    h,
    i === 1 ? LONG : i % 4 === 3 ? undefined : words,
    i === 2 ? { agent: true } : {},
  );
});

interface Thing {
  title: string;
  w: number;
  h: number;
  src?: string;
  details: Given[];
  note?: string;
  /** What the row says beside: its kind, its type. */
  row?: Partial<{ kind: Item["kind"]; mime: string; url: string; duration: number; color: number }>;
}
const THINGS: Thing[] = [
  {
    title: "Risers, issue 12",
    w: 1846,
    h: 2400,
    src: POSTER,
    details: [
      at(0.244, 0.046, 0.068, 0.054, "The dot of the i stands exactly on the cap line"),
      at(0.665, 0.62, 0.15, 0.095, "One warm line against all that green"),
      at(
        0.742,
        0.905,
        0.222,
        0.064,
        "Three lines ranged right, in the size of the issue line at the top",
      ),
      at(0.385, 0.565, 0.165, 0.125),
    ],
  },
  {
    title: "Orsund dial",
    w: 1500,
    h: 1800,
    src: DIAL,
    details: [
      at(0.4, 0.305, 0.19, 0.09, "Lower case for the name, small caps for the facts"),
      at(0.225, 0.57, 0.42, 0.3, "The only orange on the dial"),
    ],
  },
  {
    title: "Fifty parts",
    w: 1846,
    h: 2400,
    src: POSTER,
    details: FIFTY,
    note: "For the annual report: the calm of it, and the green.",
  },
  {
    title: "One part",
    w: 1846,
    h: 2400,
    src: POSTER,
    details: [at(0.665, 0.62, 0.15, 0.095, "One warm line against all that green")],
    note: "For the annual report: the calm of it, and the green.",
  },
  { title: "Plain poster", w: 1846, h: 2400, src: POSTER, details: [] },
  {
    title: "Awkward parts",
    w: 1846,
    h: 2400,
    src: POSTER,
    details: [
      at(0, 0, 1, 1, "x".repeat(2000)),
      at(0.5, 0.6, 0.0022, 0.0017, "A few pixels"),
      at(0, 0.4, 0.08, 0.1, "At the left edge"),
      at(0.92, 0.4, 0.08, 0.1, "At the right edge"),
      at(0.4, 0, 0.2, 0.05, "At the top"),
      at(0.4, 0.95, 0.2, 0.05, "At the foot"),
      at(0.1, 0.5, 0.8, 0.002, "As flat as a rule"),
    ],
  },
  {
    title: "Panorama",
    w: 8000,
    h: 640,
    src: WIDE,
    details: [
      at(0, 0, 1, 1, "All of it"),
      at(0.62, 0.2, 0.02, 0.4, "Where the blue turns"),
      at(0.98, 0, 0.02, 1, "Its last band"),
    ],
  },
  {
    title: "Long page",
    w: 900,
    h: 7200,
    src: TALL,
    details: [
      at(0.05, 0.6, 0.6, 0.03, "The second price list"),
      at(0, 0, 1, 1, "All of it"),
      at(0.05, 0.98, 0.5, 0.02, "What the foot says"),
    ],
  },
  {
    title: "Nolu logo",
    w: 640,
    h: 360,
    src: logo,
    row: { color: 0x2c2c2e },
    details: [
      at(0.05, 0.2, 0.3, 0.6, "The mark alone"),
      at(0.7, 0.35, 0.2, 0.3, "The u closes it"),
    ],
  },
  {
    title: "Tiny icon",
    w: 32,
    h: 32,
    src: ICON,
    details: [at(0.1875, 0.1875, 0.25, 0.25, "Eight pixels of orange")],
  },
  {
    title: "Nolu, a page",
    w: 1280,
    h: 800,
    src: PAGE,
    row: { kind: "url", url: "https://nolu.example/", mime: "image/png" },
    details: [at(0.59, 0.2, 0.35, 0.6, "The peach panel does all the selling")],
  },
  {
    title: "Nolu, its picture lost",
    w: 0,
    h: 0,
    row: { kind: "url", url: "https://nolu.example/gone" },
    details: [
      at(0.59, 0.2, 0.35, 0.6, "The peach panel does all the selling"),
      at(0.1, 0.1, 0.2, 0.2),
    ],
  },
  {
    title: "Dusk over the bay",
    w: 320,
    h: 180,
    src: duskStill,
    row: { kind: "video", mime: "video/mp4", duration: 4 },
    details: [
      at(0.4, 0.4, 0.2, 0.3, "The sun touches the water", { at: 2.4, agent: true }),
      at(0.1, 0.1, 0.3, 0.3, "The still's own sky"),
    ],
  },
  {
    title: "Bouncing ball",
    w: 160,
    h: 120,
    src: bounce,
    row: { kind: "gif", mime: "image/gif" },
    details: [at(0.3, 0.3, 0.3, 0.4, "It squashes before it lands")],
  },
];
const PDF = "Orchard Press brand book";
const PDF_DETAILS = [
  at(0.08, 0.15, 0.24, 0.24, "The figure alone carries the page", { page: 1 }),
  at(0.08, 0.44, 0.8, 0.12, "Four lines, then a short one", { page: 1 }),
  at(0.08, 0.15, 0.24, 0.24, "The same figure four pages on", { page: 4, agent: true }),
];

const thingOf = (item: Item) => THINGS.find((t) => t.title === item.title);
const DAY = 86_400_000;

function libraryOf(): MockLibrary {
  const library = new MockLibrary({
    agentAccess: true,
    library: {
      collections: [],
      items: THINGS.map((t, i) => ({
        file: `thing-${i}`,
        title: t.title,
        age: (i + 1) * DAY,
        width: t.w || 640,
        height: t.h || 360,
        sourceUrl: "https://journal.example.org/covers/risers",
        collections: [],
        tags: ["cover", "green", "stairs"],
        palette: [
          { color: 0x1f5b3c, share: 420 },
          { color: 0xefd9b4, share: 300 },
          { color: 0xc98a2b, share: 180 },
          { color: 0x0e3426, share: 100 },
        ],
      })),
      boards: [],
    },
  });
  for (const row of library.tables.item.values()) {
    const t = THINGS.find((x) => x.title === row.title);
    if (t?.note) row.note = t.note;
    if (t?.row) Object.assign(row, t.row);
  }
  return library;
}

const host: HostServices = {
  mediaUrl: (item, use) => {
    const t = thingOf(item);
    if (item.title === PDF) return pageOf(1, { width: 768 });
    if (!t || item.width === 0) return undefined;
    if (use === "play") {
      if (item.kind === "video") return dusk;
      return item.kind === "gif" ? bounce : undefined;
    }
    const other = window.__pointedPictures?.[t.title];
    return (typeof other === "object" ? use === "focus" && other.focus : other) || t.src;
  },
  pageUrl: (item, page, ask) => (item.title === PDF ? pageOf(page, ask) : undefined),
};

function PointedStory(): ReactElement {
  const [{ client, agent, library }] = useState(() => {
    const library = libraryOf();
    return {
      library,
      client: leavable(createCoreClient(inProcessTransport(library.connect()))),
      agent: createCoreClient(inProcessTransport(library.connect({ kind: "agent" }))),
    };
  });
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void (async () => {
      const ids: Record<string, ItemID> = {};
      for (const row of library.tables.item.values()) ids[row.title ?? ""] = row.id;
      const { outcomes } = await client.call("items.add", {
        inputs: [
          {
            kind: "data",
            mime: "application/pdf",
            base64: btoa(
              "%PDF-1.4\n1 0 obj<</Type/Page/MediaBox[0 0 612 792]>>endobj\ntrailer<<>>\n%%EOF",
            ),
            fileName: `${PDF}.pdf`,
            title: PDF,
          },
        ],
      });
      const [added] = outcomes;
      if (added && "id" in added) {
        ids[PDF] = added.id;
        library.pages.set(added.id, { pages: PAGES });
      }
      const all = [...THINGS, { title: PDF, details: PDF_DETAILS }];
      for (const { title, details } of all) {
        const itemId = ids[title];
        if (!itemId) continue;
        for (const { agent: byAgent, ...given } of details)
          await (byAgent ? agent : client).call("details.add", { itemId, ...given });
      }
      // The picture of a page is gone, and what was said of it stays.
      for (const row of library.tables.item.values())
        if (thingOf(row as unknown as Item)?.w === 0) Object.assign(row, { width: 0, height: 0 });
      window.__pointed = { client, agent, ids };
      setReady(true);
    })();
  }, [client, agent, library]);
  return ready ? (
    <App client={client} host={storyHost(host, true)} initial={{ view: "all" }} />
  ) : (
    <div data-settling="" />
  );
}

export default {
  title: "App/Pointed",
  component: PointedStory,
  parameters: { layout: "fullscreen" },
  tags: ["no-snap"],
} satisfies Meta<typeof PointedStory>;
export const Library = {};
