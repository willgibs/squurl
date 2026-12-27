import { App, type HostServices } from "@squurl/app";
import "@squurl/app/styles.css";
import { samplePicture } from "@squurl/app/sample";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useState } from "react";
import museum from "../../museum/library.json";
import { storyHost, storyMediaUrl } from "./fakeHost.ts";

declare global {
  interface Window {
    /** The story's core, and the path the panel for a library answers with. */
    __away?: {
      library: MockLibrary;
      chosen: string | null;
      /** Until then a library that was chosen is being opened. */
      opens?: Promise<void>;
      opened?: () => void;
    };
  }
}

const PICTURES = new Map(museum.items.map((item) => [item.sourceUrl, item.file]));

/** As the Mac app says it (native LibraryOpenFailure). */
const SENTENCES = {
  failed:
    "Your items are still in the library’s folder. Try again, or look at the folder in Finder.",
  damaged:
    "Part of your library is damaged, so Squurl keeps it closed. Your files are still in its folder.",
};

interface Setup {
  /** The disk the library is on. */
  disk?: string;
  path?: string;
  /** Its disk is away, or it is not where it was. */
  is: "open" | "opening" | "away" | "gone" | "another" | "failed" | "damaged";
  /** Libraries that were left for another, the last first. */
  earlier?: readonly string[];
}

/** The library on a disk that goes and comes: `window.__away.library.service.place` does both. */
function AwayStory({ disk = "T7", path, is, earlier = [] }: Setup): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary({ library: museum, name: "Library" });
    const { place } = library.service;
    const known = place.disks.some((d) => d.name === disk);
    place.put(
      path ?? `/Volumes/${disk}/Pictures/Main.squurllibrary`,
      known ? undefined : { name: disk, at: `/Volumes/${disk}`, free: 1e12 },
    );
    if (is === "away") place.disconnect(disk);
    if (is === "gone") place.lose();
    if (is === "failed" || is === "damaged") place.fail(SENTENCES[is]);
    if (is === "another") place.lose("another_library");
    if (earlier.length > 0) {
      place.disks.push({ name: "Archive", at: "/Volumes/Archive", free: 1e12 });
      place.disconnect("Archive");
    }
    for (const left of earlier) place.leave(left);
    window.__away = { library, chosen: null };
    if (is === "opening") {
      const mine = window.__away;
      mine.opens = new Promise((done) => {
        mine.opened = done;
      });
    }
    const core = createCoreClient(inProcessTransport(library.connect()));
    const client: CoreClient = {
      ...core,
      call: (async (command: string, ...args: unknown[]) => {
        // At a start nothing answers before the library has opened.
        if (command === "place.open" || is === "opening") await window.__away?.opens;
        return (core.call as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...args);
      }) as CoreClient["call"],
    };
    const host: HostServices = storyHost({
      mediaUrl: (item, use, size) => {
        const work = item.sourceUrl === undefined ? undefined : PICTURES.get(item.sourceUrl);
        return work ? samplePicture(work, use, size) : storyMediaUrl(item, use, size);
      },
      revealLibrary: async () => {},
      libraryFailure: async () =>
        place.place().state === "failed"
          ? ({ reason: is === "failed" ? "other" : "damaged" } as const)
          : undefined,
      relaunch: async () => {},
      chooseLibrary: async () => window.__away?.chosen ?? null,
      // As the Mac app: only of one that was chosen and is damaged, and then it opens.
      libraryCopies: async (chosen) =>
        (chosen ? place.damagedChoice : is !== "failed" && place.place().state === "failed")
          ? [{ date: "2026-12-07T14:30:00Z", reason: "daily" }]
          : [],
      openLibraryCopy: async () => {
        const path = place.damagedChoice ?? "";
        place.damaged.delete(path);
        const id = place.earlierAt(path);
        await (id ? client.call("place.openEarlier", { id }) : client.call("place.open", { path }));
      },
    });
    return { client, host };
  });
  const app = <App client={env.client} host={env.host} />;
  // What reads this story does not wait for an opening that has no end.
  return is === "opening" ? (
    <div data-never-settles="" style={{ display: "contents" }}>
      {app}
    </div>
  ) : (
    app
  );
}

export default {
  title: "App/Library away",
  component: AwayStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof AwayStory>;
type Story = StoryObj<typeof AwayStory>;

export const DiskAway: Story = { args: { is: "away" } };
export const LongName: Story = {
  args: {
    is: "away",
    disk: "Studio Archive 2019–2026 (Backup of the Backup, do not erase)",
  },
};
export const NotThere: Story = { args: { is: "gone" } };
export const OnThisMac: Story = {
  args: { is: "gone", path: "~/Pictures/Squurl/Main.squurllibrary" },
  tags: ["no-snap"],
};
export const AnotherInItsPlace: Story = { args: { is: "another" } };
/** A very large one, at the start: nothing answers yet. */
export const Opening: Story = { args: { is: "opening" }, tags: ["no-snap"] };
export const Open: Story = { args: { is: "open" }, tags: ["no-snap"] };
const LEFT = [
  "~/Pictures/Squurl/Main.squurllibrary",
  "~/Desktop/Everything for the exhibition in autumn, first and second selection.squurllibrary",
  "/Volumes/Archive/Main.squurllibrary",
];
/** It is there and did not open: another one can be opened all the same. */
export const DidNotOpen: Story = { args: { is: "failed" } };
export const DamagedWithOthers: Story = {
  args: { is: "damaged", earlier: LEFT },
  tags: ["snap-day-2026-12-25"],
};
export const OthersAreThere: Story = { args: { is: "away", earlier: LEFT } };
export const OpenWithOthers: Story = {
  args: { is: "open", earlier: LEFT },
  tags: ["no-snap"],
};
