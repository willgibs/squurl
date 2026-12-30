// Squurl from any app, on the museum pictures: the panel over a design canvas, a dark editor, a white
// page and a busy picture. In the Mac app the window is the glass; here the story draws it.
import type { ItemKind } from "@squurl/api/types";
import { AnyApp, type AnyAppHost, PANEL } from "@squurl/app/any-app";
import { samplePicture } from "@squurl/app/sample";
import "@squurl/app/styles.css";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import samples from "@squurl/core-mock/sample-library" with { type: "json" };
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import museum from "../../museum/library.json";

declare global {
  interface Window {
    /** Test hook: the core under the panel, another client of it, what the host was asked, and the shell's call to open. */
    __anyApp?: {
      library: MockLibrary;
      client: CoreClient;
      asked: [what: string, detail?: unknown][];
      open(): void;
      /** What `copyPicture` and `copyText` do: refuse when set, or the next time only. */
      refuse: boolean | "once";
    };
  }
}

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 13, 9);
const FILES = new Map([...museum.items, ...samples.items].map((i) => [i.sourceUrl, i.file]));

const WORDS: { kind: ItemKind; title?: string; note?: string; url?: string }[] = [
  { kind: "note", note: "Glaze should pool at the foot, not at the lip." },
  { kind: "url", title: "Type specimens to revisit", url: "https://example.com/type-specimens" },
  {
    kind: "note",
    note: "Vase shapes to draw:\nbottle, gourd, meiping, and the one with the ear handles that Ana photographed in the basement room.\nAsk her for the negatives.",
  },
  { kind: "url", url: "https://example.org/objects/vase/1994-201-a-b?view=full" },
];
const LONG =
  "Capriccio: A Palace with a Courtyard by the Lagoon, with Figures, Boats and a Distant View of the Church";

/** All the app's panel may ask of the library (`PanelSession.commands` in SquurlShell). */
const MAY_ASK = ["library.info", "collections.list", "tags.list", "items.query", "items.get"];

interface Setup {
  /** What stands behind the panel. */
  over?: "canvas" | "editor" | "white" | "picture";
  /** Typed into the field once it is open. */
  type?: string;
  /** Keys pressed after that. */
  keys?: string[];
  /** Notes and links stand among the pictures. */
  words?: boolean;
  /** Every title is long. */
  long?: boolean;
  items?: number;
  /** The app's own sample library, for pictures of it: its files are not served here. */
  samples?: boolean;
}

function make(s: Setup, setHeight: (height: number) => void) {
  const from = s.samples ? samples : museum;
  const items = from.items.slice(0, s.items ?? 177).map((item, i) => ({
    ...item,
    ...(s.long ? { title: `${LONG} ${i + 1}` } : {}),
    age: (1 + i) * DAY,
  }));
  const library = new MockLibrary({
    startTime: NOW,
    library: { collections: [...from.collections], items },
  });
  const rows = [...library.tables.item.values()].sort((a, b) => b.addedAt - a.addedAt);
  if (s.words)
    for (const [i, words] of WORDS.entries()) {
      const row = rows[1 + i * 2];
      const none = { title: undefined, sourceUrl: undefined, sourceTitle: undefined };
      if (row) Object.assign(row, none, { width: 0, height: 0, color: undefined }, words);
    }
  const line = inProcessTransport(library.connect());
  const client = createCoreClient({
    ...line,
    send: (request) =>
      MAY_ASK.includes(request.command)
        ? line.send(request)
        : Promise.reject(new Error(`The panel may not ask for ${request.command}`)),
  });
  const asked: [string, unknown?][] = [];
  let open = () => {};
  const test: NonNullable<Window["__anyApp"]> = {
    library,
    client: createCoreClient(inProcessTransport(library.connect())),
    asked,
    open: () => open(),
    refuse: false,
  };
  const copy = (what: string) => async (detail: unknown) => {
    asked.push([what, detail]);
    const { refuse } = test;
    if (refuse === "once") test.refuse = false;
    if (refuse) throw new Error("refused");
  };
  const key = `palette.recent:${library.id}`;
  const host: AnyAppHost = {
    mediaUrl: (item, use, size) => {
      const file = item.sourceUrl && FILES.get(item.sourceUrl);
      return file ? samplePicture(file, use, size) : undefined;
    },
    copyText: copy("copyText"),
    copyPicture: copy("copyPicture"),
    keepInSight: async (ids) => {
      asked.push(["keepInSight", ids]);
      return test.refuse ? { most: 5, already: 5 } : { kept: ids.length };
    },
    dragOut: async (saves) => {
      asked.push(["dragOut", saves]);
      return "copy";
    },
    preferences: async () => ({
      [key]: JSON.stringify(
        rows
          .slice(30, 60)
          .filter((_, i) => i % 3 === 0)
          .map((r) => r.id),
      ),
    }),
    onOpen: (listener) => {
      open = listener;
      return () => {};
    },
    takesKeys: () => asked.push(["takesKeys"]),
    setHeight: async (height) => setHeight(height),
    drawn: () => asked.push(["drawn"]),
    close: () => asked.push(["close"]),
    copied: () => asked.push(["copied"]),
    show: (id) => asked.push(["show", id]),
  };
  return { client, host, test };
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
async function until(done: () => unknown): Promise<void> {
  while (!done()) await frame();
}

async function run(s: Setup, open: () => void): Promise<void> {
  const field = () => document.querySelector<HTMLInputElement>(".sq-any-input");
  await until(field);
  open();
  await until(() => document.querySelector(".sq-any-tile, .sq-any-message"));
  if (s.type) {
    const input = field() as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, s.type);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const was = document.querySelector(".sq-any-list")?.innerHTML;
    await until(() => document.querySelector(".sq-any-list")?.innerHTML !== was);
  }
  for (const key of s.keys ?? []) {
    field()?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    await frame();
    await frame();
  }
  await until(() => [...document.images].every((i) => i.complete));
  await Promise.all([...document.images].map((i) => i.decode().catch(() => {})));
}

function Desk(s: Setup): ReactElement {
  const [height, setHeight] = useState(PANEL.height);
  const [{ client, host, test }] = useState(() => make(s, setHeight));
  const [settling, setSettling] = useState(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: driven once.
  useEffect(() => {
    window.__anyApp = test;
    void run(s, test.open).then(() => setSettling(false));
  }, []);
  return (
    <div className="desk" data-over={s.over ?? "canvas"}>
      <style>{DESK}</style>
      {s.over === "editor" ? <pre>{CODE.repeat(3)}</pre> : null}
      <div className="glass" style={{ width: PANEL.width, height }}>
        <AnyApp client={client} host={host} now={() => new Date(NOW)} />
      </div>
      {settling ? <span data-settling="" hidden /> : null}
    </div>
  );
}

/** What a person might be in: frames on a gray canvas, code, a white page, a busy picture. */
const DESK = `
.desk { position: fixed; inset: 0; overflow: hidden; background: #fff }
.desk[data-over="canvas"] { background:
  linear-gradient(#fff, #fff) 90px 70px / 300px 540px no-repeat,
  linear-gradient(#1f3a5f, #1f3a5f) 420px 70px / 300px 200px no-repeat,
  linear-gradient(#fff, #fff) 420px 70px / 300px 540px no-repeat,
  linear-gradient(#f3c9a5, #f3c9a5) 750px 150px / 420px 380px no-repeat, #e5e5e5 }
.desk[data-over="editor"] { background: #16181d }
.desk[data-over="picture"] { background: center / cover url(${samplePicture(museum.items[16]?.file ?? "", "focus")}) }
.desk pre { margin: 24px 56px; font: 13px/22px var(--sq-font-mono); color: #9fb3c8 }
.desk .glass { position: absolute; top: 90px; left: 50%; overflow: hidden; border-radius: 20px;
  transform: translateX(-50%); background: var(--sq-glass-panel-tint);
  -webkit-backdrop-filter: var(--sq-blur-glass); backdrop-filter: var(--sq-blur-glass);
  box-shadow: var(--sq-glass-edge), 0 24px 64px -12px rgb(0 0 0 / 0.45) }
body:has(.desk) { background: none }
`;
const CODE = `const spring = { stiffness: 320, damping: 28 };

export function Card({ title, cover }: CardProps) {
  const [open, setOpen] = useState(false);
  return (
    <motion.article layout transition={spring} onClick={() => setOpen(!open)}>
      <img src={cover} alt="" />
      <h2>{title}</h2>
    </motion.article>
  );
}

`;

export default {
  title: "App/From any app",
  component: Desk,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof Desk>;
type Story = StoryObj<typeof Desk>;

// Many large pictures make a large comparison picture, so of those that differ little one is kept.
export const Opened: Story = { args: {} };
export const OpenedOverWhite: Story = { args: { over: "white" }, tags: ["no-snap"] };
export const Found: Story = {
  args: { type: "vase", keys: ["ArrowDown", "ArrowRight"] },
  tags: ["no-snap"],
};
export const FoundOverPicture: Story = {
  args: { type: "vase", over: "picture" },
  tags: ["no-snap"],
};
export const One: Story = { args: { type: "amphora", over: "editor" } };
export const None: Story = { args: { type: "zeppelin" } };
export const LongTitle: Story = { args: { long: true, type: "capriccio" }, tags: ["no-snap"] };
export const WordsAmongPictures: Story = { args: { words: true, type: "vase" } };
export const RecentWords: Story = { args: { words: true }, tags: ["no-snap"] };
export const AColor: Story = { args: { type: "teal" }, tags: ["no-snap"] };
export const Copied: Story = {
  args: { type: "vase", keys: ["ArrowDown", "ArrowRight", "Enter"] },
  tags: ["no-snap"],
};
export const Large: Story = { args: { type: "vase", keys: ["ArrowDown", "ArrowRight", " "] } };
export const LargeNote: Story = {
  args: { words: true, type: "meiping", keys: ["ArrowDown", " "] },
};
export const LargeLink: Story = {
  args: { words: true, type: "specimens", keys: ["ArrowDown", " "] },
};
export const LargeAddress: Story = {
  args: { words: true, type: "1994", keys: ["ArrowDown", " "] },
};
export const Empty: Story = { args: { items: 0 } };

/** The app's own samples, for a pull request's pictures: `?args=over:editor;type:coffee`. */
export const Samples: Story = {
  args: { samples: true, over: "canvas", type: "" },
  tags: ["no-snap"],
};
