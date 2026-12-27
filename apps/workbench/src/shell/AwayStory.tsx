import { App, type HostServices } from "@squurl/app";
import "@squurl/app/styles.css";
import { samplePicture } from "@squurl/app/sample";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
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

export interface Setup {
  /** The disk the library is on. */
  disk?: string;
  path?: string;
  /** Its disk is away, or it is not where it was. */
  is: "open" | "opening" | "away" | "gone" | "another" | "failed" | "damaged";
  /** Libraries that were left for another, the last first. */
  earlier?: readonly string[];
  /** Another library, that Finder gave the app: the question about it stands. */
  given?: {
    path: string;
    changedAt?: string;
    copy?: boolean;
    /** When the library in the window was changed. */
    currentChangedAt?: string;
    /** What the core says when it is opened. */
    refusal?: string;
  };
}

/** The app with a library on a disk that goes and comes: `window.__away.library.service.place` does both. */
export function AwayStory({ disk = "T7", path, is, earlier = [], given }: Setup): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary({ library: museum, name: "Library" });
    const { place } = library.service;
    const known = place.disks.some((d) => d.name === disk);
    place.put(
      path ?? `/Volumes/${disk}/Pictures/Main.squurllibrary`,
      known ? undefined : { name: disk, at: `/Volumes/${disk}` },
    );
    if (is === "away") place.disconnect(disk);
    if (is === "gone") place.lose();
    if (is === "failed" || is === "damaged") place.fail(SENTENCES[is]);
    if (is === "another") place.lose("another_library");
    if (earlier.length > 0) {
      place.disks.push({ name: "Archive", at: "/Volumes/Archive" });
      place.disconnect("Archive");
    }
    for (const left of earlier) place.leave(left);
    if (given) {
      const { path: other, currentChangedAt, refusal, ...known } = given;
      place.libraries.add(other);
      place.known.set(other, known);
      if (currentChangedAt) place.known.set(place.path, { changedAt: currentChangedAt });
      if (refusal) place.refusals.set(other, refusal);
    }
    let held = given?.path ?? null;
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
      givenLibrary: async () => {
        const path = held;
        held = null;
        return path;
      },
      onLibraryGiven: (listener) => {
        const give = (e: Event) => {
          held = (e as CustomEvent<string>).detail;
          listener();
        };
        window.addEventListener("story-library-given", give);
        return () => window.removeEventListener("story-library-given", give);
      },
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
