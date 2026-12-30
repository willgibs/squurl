import type { BoardItem, BoardNode, Item, NodeID } from "@squurl/api/types";
import { type LaidPage, layPages } from "@squurl/app/board-pages";
import "@squurl/app/styles.css";
import { samplePicture } from "@squurl/app/sample";
import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useRef, useState } from "react";
import museum from "../../museum/library.json";

declare global {
  interface Window {
    /** The page that shows, as the Mac app's shell is told of it. */
    __credits?: LaidPage;
  }
}

interface Setup {
  /** How many pictures are on the board. */
  pictures: number;
  scheme: "light" | "dark";
  /** Which page of the credits. */
  page?: number;
  /** The frame before them. */
  frame?: { w: number; h: number };
  /** What some of the records say instead, in turn. */
  says?: readonly Partial<Item>[];
}

const PICTURES = new Map(museum.items.map((i) => [i.sourceUrl, i.file]));

/** The page of a PDF as the Mac app prints it: by the same code, in a page of its own. */
function CreditsStory(p: Setup): ReactElement {
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<LaidPage | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    void (async () => {
      const library = new MockLibrary({ library: museum });
      const client = createCoreClient(inProcessTransport(library.connect()));
      const { rows } = await client.call("items.query", { limit: p.pictures });
      const { items } = await client.call("items.get", { ids: rows.map((r) => r[0]) });
      const records = items.map((item, i) => ({ ...item, ...p.says?.[i % p.says.length] }));
      const { w, h } = p.frame ?? { w: 1600, h: 1000 };
      const id = (n: number) => `node_${String(n).padStart(26, "0")}` as NodeID;
      const nodes = [
        { id: id(0), x: 0, y: 0, w, h, z: 0, frame: { title: "Round one" } },
        ...records.map((r, i) => ({
          id: id(i + 1),
          x: (i % 40) * (w / 40),
          y: Math.floor(i / 40) * 20,
          w: 20,
          h: 20,
          z: i + 1,
          item: { itemId: r.id },
        })),
      ] as unknown as BoardNode[];
      const pages = layPages(
        el,
        {
          nodes,
          items: records as unknown as BoardItem[],
          records,
          missing: [],
          background: p.scheme,
          credits: true,
        },
        (item, use) => {
          const file = PICTURES.get(library.tables.item.get(item.id)?.sourceUrl ?? "");
          return file && samplePicture(file, use);
        },
      );
      const laid = await pages.lay(1 + (p.page ?? 0));
      window.__credits = laid;
      setSize(laid);
    })();
  }, []);
  // The whole page in the window, so that its picture shows what is on it.
  const fit = size ? Math.min(1, innerWidth / size.width, innerHeight / size.height) : 1;
  return (
    <div
      ref={host}
      data-settling={size ? undefined : ""}
      style={{ position: "relative", width: size?.width, height: size?.height, zoom: fit }}
    />
  );
}

export default {
  title: "App/Board credits",
  component: CreditsStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof CreditsStory>;
type Story = StoryObj<typeof CreditsStory>;

const SAYS: readonly Partial<Item>[] = [
  {},
  { author: undefined },
  {},
  {
    title:
      "A study for the great hall, with the windows to the harbor drawn twice, once as they were and once as they were wanted",
    author:
      "Lena Orsund, Tomás Beltrán-Achterberg, Studio Quarterdeck and the students of the Hafenschule für Gestaltung",
  },
  { title: undefined, sourceTitle: undefined },
  { author: "北斎", title: "神奈川沖浪裏" },
  { sourceUrl: undefined, sourceTitle: undefined, author: "Ada" },
  {},
];
/** One picture. */
export const One: Story = { args: { pictures: 1, scheme: "light" } };
/** A board of one page with a few pictures. */
export const Few: Story = { args: { pictures: 7, scheme: "light" } };
export const FewDark: Story = { args: { pictures: 7, scheme: "dark" } };
/** Some say no maker, one says a great deal, and some say almost nothing. */
export const Awkward: Story = { args: { pictures: 16, scheme: "light", says: SAYS } };
export const AwkwardDark: Story = { args: { pictures: 16, scheme: "dark", says: SAYS } };
/** Several pages: the first, and the last. */
export const Many: Story = { args: { pictures: 60, scheme: "light" } };
export const ManyLast: Story = { args: { pictures: 58, scheme: "light", page: 3 } };
/** After a tall frame. */
export const Tall: Story = {
  args: { pictures: 24, scheme: "light", says: SAYS, frame: { w: 1080, h: 1350 } },
};
