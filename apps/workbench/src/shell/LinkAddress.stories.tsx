// A link's own address (round 9, option A): where it is shown, its tooltip and the
// item menu's link actions, each on a library of its own items (never the shared sample one,
// whose grid baselines would all move).
import type { AddInput } from "@squurl/api/types";
import { App, type HostServices } from "@squurl/app";
import "@squurl/app/styles.css";
import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useEffect, useState } from "react";
import { storyHost, storyMediaUrl } from "./fakeHost.ts";

declare global {
  interface Window {
    /** Test hooks: the story's mock library. */
    __linkMock?: { library: MockLibrary };
  }
}

const plainHost: HostServices = { mediaUrl: storyMediaUrl };

const LINK = "https://studio.example.com/work/harbour-festival-posters";
const PAGE = "https://journal.example.org/2026/11/notes-on-poster-type";
// The board's window 5 address, as stored.
const LONG =
  "https://www.archive.example.co.uk/collections/2026/posters/swiss-style/plakat-f%C3%BCr-die-ausstellung-%E2%80%9Eform%E2%80%9C-z%C3%BCrich?ref=feed&page=2#detail";
// A hostile address: a user part dressed as a site, right-to-left segments, a query thousands
// of characters long.
const ODD = `https://good.example@evil.example/%D7%A9%D7%9C%D7%95%D7%9D/%D7%A2%D7%95%D7%9C%D7%9D/123?q=${"z".repeat(3600)}`;
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";

const INPUTS = {
  own: { kind: "url", url: LINK, title: "Harbour Festival posters" },
  found: {
    kind: "url",
    url: LINK,
    title: "Harbour Festival posters",
    sourceUrl: PAGE,
    sourceTitle: "Notes on poster type",
  },
  long: {
    kind: "url",
    url: LONG,
    title: "Plakat für die Ausstellung „Form“",
    sourceUrl: "https://forum.example.net/t/swiss-posters/88",
    sourceTitle: "Swiss posters, a thread",
  },
  odd: {
    kind: "url",
    url: ODD,
    title: "An odd address",
    sourceUrl: "https://forum.example.net/t/odd",
    sourceTitle: "An odd thread",
  },
  image: {
    kind: "data",
    mime: "image/png",
    base64: PNG,
    title: "Harbour Festival poster",
    sourceUrl: PAGE,
    sourceTitle: "Notes on poster type",
  },
} satisfies Record<string, AddInput>;

type Show = "inspector" | "tooltip" | "menu";

interface Setup {
  /** One item, or "pair": two links (different addresses), for a menu on several items. */
  item: keyof typeof INPUTS | "pair";
  show: Show;
  /** A record from before contract 0.5.0: a link with no address of its own. */
  legacy?: boolean;
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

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

const card = () => document.querySelector<HTMLElement>(".sq-grid [role='option']");

async function drive(show: Show): Promise<void> {
  await until(settled);
  const c = await until(card);
  // The card's record (what the menu reads) arrives after the card is laid out.
  await until(() => window.__squurlShell?.grid?.controller.record(0));
  if (show === "menu") {
    const r = c.getBoundingClientRect();
    c.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: r.left + r.width / 2,
        clientY: r.top + 24,
      }),
    );
    await until(() => document.querySelector("[role='menuitem']"));
    return;
  }
  c.focus();
  c.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await until(() => document.querySelector(".sq-shell-inspector"));
  if (show === "tooltip") {
    // As the pointer would: the tooltip opens after its hover delay, with no focus ring.
    const link = await until(() =>
      document.querySelector<HTMLElement>(".sq-focus-page-address, .sq-inspector-source a"),
    );
    const r = link.getBoundingClientRect();
    const at = { bubbles: true, clientX: r.left + 40, clientY: r.top + 8 };
    for (const type of ["pointerover", "pointerenter", "mouseover", "mouseenter"]) {
      link.dispatchEvent(new PointerEvent(type, { ...at, pointerType: "mouse" }));
    }
    for (const type of ["pointermove", "mousemove"]) {
      link.dispatchEvent(new PointerEvent(type, { ...at, pointerType: "mouse" }));
    }
    await until(() => document.querySelector(".sq-tooltip"));
  }
}

function LinkStory({ item, show, legacy = false }: Setup): ReactElement {
  const [{ client, library }] = useState(() => {
    const library = new MockLibrary({ items: 0, seed: 3 });
    window.__linkMock = { library };
    return { library, client: createCoreClient(inProcessTransport(library.connect())) };
  });
  const [host] = useState(() => storyHost(plainHost));
  const [ready, setReady] = useState(false);
  const [driving, setDriving] = useState(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per story.
  useEffect(() => {
    void client
      .call("items.add", {
        inputs: item === "pair" ? [INPUTS.own, INPUTS.long] : [INPUTS[item]],
      })
      .then(() => {
        if (legacy) for (const row of library.tables.item.values()) delete row.url;
        setReady(true);
      });
  }, []);
  useEffect(() => {
    if (ready)
      void drive(show)
        .then(frame)
        .then(() => setDriving(false));
  }, [ready, show]);
  if (!ready) return <div data-settling="" />;
  return (
    <div style={{ display: "contents" }}>
      <App client={client} host={host} initial={{ view: "all" }} />
      {driving ? <span data-settling="" data-story-driving="" hidden /> : null}
    </div>
  );
}

export default {
  title: "App/Link address",
  component: LinkStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof LinkStory>;
type Story = StoryObj<typeof LinkStory>;

/** A link saved on its own: one address under Link, no Found on line. */
export const SavedOnItsOwn: Story = { args: { item: "own", show: "inspector" } };
/** A link found on another page: its address, then "Found on <site>". */
export const FoundOnAPage: Story = { args: { item: "found", show: "inspector" } };
/** A long address with odd characters, shortened, with the whole address in its tooltip (hover). */
export const LongAddress: Story = { args: { item: "long", show: "tooltip" } };
/** The item menu on a link found on another page: all three link actions. */
export const MenuFoundOnAPage: Story = { args: { item: "found", show: "menu" } };
/** The item menu on a link saved on its own: no "Open Page It Was Found On". */
export const MenuSavedOnItsOwn: Story = { args: { item: "own", show: "menu" } };
/** An image: the page it came from. */
export const ImageSource: Story = { args: { item: "image", show: "inspector" } };
/** For the interaction tests: a hostile address and its tooltip. */
export const OddAddress: Story = { args: { item: "odd", show: "tooltip" }, tags: ["no-snap"] };
/** For the interaction tests: two links, for a menu on both. */
export const Pair: Story = { args: { item: "pair", show: "inspector" }, tags: ["no-snap"] };
/** For the interaction tests: a link from before 0.5.0 falls back to the Source section. */
export const Legacy: Story = {
  args: { item: "found", show: "inspector", legacy: true },
  tags: ["no-snap"],
};
