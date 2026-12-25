// Get Picture: links without a picture, and what one press brings them. The mock core has no way out
// and the pages are invented (media/pages), so what each page offers is written here, and a visit takes
// as long as the story says. What comes is given to the link through the mock itself, so its undo is real.
import { App, type HostServices } from "@squurl/app";
import "@squurl/app/styles.css";
import type { ApiError, BatchID, ItemID, ItemsFetchPictureResult } from "@squurl/api/types";
import { samplePicture } from "@squurl/app/sample";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import museum from "../../museum/library.json";
import { storyHost } from "./fakeHost.ts";
import { leavable } from "./leavable.ts";
import almanac from "./media/pages/almanac.jpg";
import cyan from "./media/pages/cyan.jpg";
import ember from "./media/pages/ember.jpg";
import idle from "./media/pages/idle.jpg";
import index from "./media/pages/index.jpg";
import marl from "./media/pages/marl.jpg";
import ondel from "./media/pages/ondel.jpg";
import paperfield from "./media/pages/paperfield.jpg";
import petal from "./media/pages/petal.jpg";
import tarn from "./media/pages/tarn.jpg";
import weft from "./media/pages/weft.jpg";

/** What a page offers: a picture, none, or the reason it cannot be read. */
interface Site {
  url: string;
  title?: string;
  picture?: string;
  error?: ApiError["details"];
}
const SITES: readonly Site[] = [
  { url: "https://ondel.example/", title: "Ondel Glassworks", picture: ondel },
  {
    url: "https://paperfield.example/faces/mollen",
    title: "Mollen, a wide sans in nine weights",
    picture: paperfield,
  },
  { url: "https://quietpress.example/margins", title: "How a small press keeps its margins" },
  { url: "https://tarn.example/", title: "tarn — bowls and vases", picture: tarn },
  {
    url: "https://saffronhill.example/bulbs",
    title: "Forty loud lilies and tulips",
    picture: ember,
  },
  { url: "https://slowalmanac.example/", title: "The Slow Almanac", picture: almanac },
  {
    url: "https://linden-archive.example/specimens/1931/wood-letter",
    error: { reason: "unreachable" },
  },
  { url: "https://idlechair.example/", title: "Idle Chair Company", picture: idle },
  { url: "https://petalpost.example/", title: "Flowers by letterbox", picture: petal },
  { url: "https://marl.example/houses", title: "Marl Architects", picture: marl },
  { url: "https://gone.example/spring", error: { reason: "http_status", status: 404 } },
  { url: "https://shadowgraph.example/folio", title: "Leaves, printed by the sun", picture: cyan },
  { url: "https://plates.example/archive/plates/", title: "Plates", picture: index },
  { url: "https://weftwork.example/", title: "Weftwork Mill", picture: weft },
];
const SITE = new Map(SITES.map((site) => [site.url, site]));

declare global {
  interface Window {
    /** Visits that wait for a test: how many, and letting them all through. */
    __visits?: { asked: string[]; waiting(): number; release(count?: number): void };
  }
}

async function pictureOf(src: string): Promise<{ base64: string }> {
  const bytes = new Uint8Array(await (await fetch(src)).arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { base64: btoa(binary) };
}

/** A core whose visits answer as the sites above do. */
function visiting(core: CoreClient, library: MockLibrary, wait: number | "held"): CoreClient {
  const held = new Set<{ batch: BatchID; go(on: boolean): void }>();
  const asked: string[] = [];
  window.__visits = {
    asked,
    waiting: () => held.size,
    release: (count = held.size) => {
      for (const one of [...held].slice(0, count)) one.go(true);
    },
  };
  const visit = async (id: ItemID, batchId: BatchID): Promise<ItemsFetchPictureResult> => {
    const row = library.tables.item.get(id);
    const url = row?.url ?? "";
    asked.push(url);
    const on = await new Promise<boolean>((done) => {
      const one = {
        batch: batchId,
        go: (is: boolean) => {
          held.delete(one);
          done(is);
        },
      };
      held.add(one);
      if (wait !== "held") setTimeout(() => one.go(true), wait * (0.6 + Math.random()));
    });
    const none = { titled: false, activityId: null };
    if (!on) return { ...none, picture: "stopped" };
    const site = SITE.get(url);
    if (!site || site.error)
      return {
        ...none,
        picture: "failed",
        error: {
          code: "FETCH_FAILED",
          message: "the page could not be read",
          details: site?.error ?? { reason: "unreachable" },
        },
      };
    const titled = !!site.title && !row?.title;
    if (site.picture)
      await core.call(
        "items.add",
        { inputs: [{ kind: "url", url, picture: await pictureOf(site.picture) }] },
        { batchId },
      );
    if (titled && site.title)
      await core.call("items.update", { id, title: site.title }, { batchId });
    return { picture: site.picture ? "added" : "none", titled, activityId: null };
  };
  const call = ((command: string, params: never, options?: { batchId?: BatchID }) => {
    if (command === "items.fetchPicture")
      return visit((params as { id: ItemID }).id, options?.batchId as BatchID);
    if (command === "items.stopPictures") {
      const mine = [...held].filter(
        (one) => one.batch === (params as { batchId: BatchID }).batchId,
      );
      for (const one of mine) one.go(false);
      return Promise.resolve({ stopped: mine.length });
    }
    return (core.call as (...of: unknown[]) => unknown)(command, params, options);
  }) as CoreClient["call"];
  return { ...core, call };
}

const FILES = new Map(museum.items.map((item) => [item.sourceUrl, item.file]));
const mediaUrl: HostServices["mediaUrl"] = (item, use, size) => {
  if (item.kind === "url") return item.width > 0 ? SITE.get(item.url ?? "")?.picture : undefined;
  const file = item.sourceUrl === undefined ? undefined : FILES.get(item.sourceUrl);
  return file === undefined ? undefined : samplePicture(file, use, size);
};

interface Setup {
  /** How long a visit takes in ms, or "held": until a test lets it through. */
  wait: number | "held";
  /** Links have their titles already. */
  titled: boolean;
  /** This many links more, all at one site that nothing answers at. */
  more: number;
}

function GetPicture({ wait, titled, more }: Setup): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary({ library: museum });
    const core = createCoreClient(inProcessTransport(library.connect()));
    const client = leavable(visiting(core, library, wait));
    const host = storyHost({ mediaUrl, visitsPages: true }, true, { "grid.cardSize": '"medium"' });
    return { library, client, host };
  });
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    void (async () => {
      const images = [...env.library.tables.item.values()].sort((a, b) => b.addedAt - a.addedAt);
      const links: Site[] = [
        ...SITES,
        ...Array.from({ length: more }, (_, i) => ({ url: `https://many.example/${i + 1}` })),
      ];
      const { outcomes } = await env.client.call("items.add", {
        inputs: links.map(({ url, title }) => ({
          kind: "url",
          url,
          ...(titled && title ? { title } : {}),
        })),
      });
      // A picture after each link, as a library has them.
      let at = Date.now();
      outcomes.forEach((outcome, i) => {
        const row =
          outcome.status === "added" ? env.library.tables.item.get(outcome.id) : undefined;
        if (row) row.addedAt = at -= 60_000;
        const image = images[i];
        if (image) image.addedAt = at -= 60_000;
      });
      if (live) setReady(true);
    })();
    return () => {
      live = false;
    };
  }, [env, titled, more]);
  return ready ? (
    <App client={env.client} host={env.host} initial={{ view: "all" }} />
  ) : (
    <div data-settling="" />
  );
}

const meta = {
  title: "App/Get Picture",
  component: GetPicture,
  parameters: { layout: "fullscreen" },
  tags: ["no-snap"],
  args: { wait: 900, titled: false, more: 0 },
} satisfies Meta<typeof GetPicture>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Links: Story = {};
/** Every visit waits until a test lets it through. */
export const Held: Story = { args: { wait: "held" } };
export const HeldWithTitles: Story = { args: { wait: "held", titled: true } };
/** Most of them at one site, where they go one after another. */
export const Many: Story = { args: { wait: 300, more: 60 } };
