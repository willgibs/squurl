// Save Video to Squurl: a file is fetched by the app as an image is; a stream is told so.
import { describe, expect, test, vi } from "vitest";
import { describeTarget, type LastSave, outcome } from "./last-save.ts";
import { viewFor } from "./popup-view.ts";
import { buildSave, onlyStreams } from "./request.ts";
import { save } from "./save.ts";
import { badgeFor } from "./state.ts";

const PAGE = "https://motion.example.org/title-cards";
const FILE = "https://media.example.org/loops/title-card.mp4?v=3";
const TITLE = "Title cards";

const failed = (reason: string) => async (message: unknown) => ({
  status: "ok",
  id: (message as { id: string }).id,
  result: {
    outcomes: [
      { status: "failed", index: 0, error: { code: "FETCH_FAILED", details: { reason } } },
    ],
  },
});

describe("a video with a file", () => {
  test("is asked for as a video, with the page's address and title", () => {
    const built = buildSave("video", { srcUrl: FILE, pageUrl: PAGE }, TITLE, "x-1");
    expect(built).toEqual({
      ok: true,
      request: {
        v: 1,
        id: "x-1",
        command: "items.add",
        params: {
          inputs: [
            { kind: "url", url: FILE, expect: "media", sourceUrl: PAGE, sourceTitle: TITLE },
          ],
        },
      },
    });
  });

  test("over what the app fetches says what to do instead", async () => {
    const state = await save(failed("too_large"), "video", { srcUrl: FILE, pageUrl: PAGE }, TITLE);
    expect(state).toEqual({ kind: "problem", reason: "file_too_large" });
  });
});

describe("a video that only streams", () => {
  test.each([
    undefined,
    "",
    "blob:https://motion.example.org/5d1c",
    "mediastream:5d1c",
    "https://media.example.org/loops/master.m3u8",
    "https://media.example.org/loops/master.M3U8?token=1",
    "https://media.example.org/loops/manifest.mpd",
    "https://media.example.org/loops/film.ism/manifest",
  ])("%s is one", (address) => expect(onlyStreams(address)).toBe(true));

  test.each([
    FILE,
    "https://media.example.org/watch?file=master.m3u8",
    "https://media.example.org/m3u8/loop.webm",
    "http://media.example.org/loop",
    "javascript:alert(1)",
  ])("%s is none", (address) => expect(onlyStreams(address)).toBe(false));

  test("is never sent, and the panel says what does work", async () => {
    const send = vi.fn();
    const info = { srcUrl: "blob:https://motion.example.org/5d1c", pageUrl: PAGE };
    const state = await save(send, "video", info, TITLE);
    expect(send).not.toHaveBeenCalled();
    expect(state).toEqual({ kind: "problem", reason: "streams" });
    expect(badgeFor(state)).toEqual({
      text: "!",
      title: "This video only streams, so there is no file to save.",
    });
    const last: LastSave = {
      id: "a",
      kind: "video",
      ...describeTarget("video", info, TITLE),
      at: 0,
      retry: { info, title: TITLE },
      ...outcome(state),
    };
    expect(viewFor({ last, connection: "connected" })).toMatchObject({
      title: "Could not save this video",
      lines: [
        "It only streams, so there is no file to save. Record it with ⌘⇧5 into a watched folder, and Squurl adds it.",
      ],
      row: { name: TITLE, detail: "motion.example.org · video" },
      actions: [],
    });
  });

  test("is also one whose address turned out to hold a playlist; an image's stays an address", async () => {
    const info = { srcUrl: FILE, pageUrl: PAGE };
    expect(await save(failed("not_media"), "video", info, TITLE)).toEqual({
      kind: "problem",
      reason: "streams",
    });
    expect(await save(failed("not_media"), "image", info, TITLE)).toEqual({
      kind: "problem",
      reason: "not_media",
    });
  });
});
