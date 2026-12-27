// The pictures chosen in the wall on their way to the app, and what the panel says of them.
import { describe, expect, test, vi } from "vitest";
import {
  describeTarget,
  finished,
  finishedPictures,
  type LastSave,
  marksOf,
  readSession,
  SESSION,
  whatOf,
} from "./last-save.ts";
import { REASON_LINES, tally, viewFor, whyFailed } from "./popup-view.ts";
import { type Chosen, chosenFrom } from "./request.ts";
import { savePictures, TOGETHER } from "./save.ts";
import type { State } from "./state.ts";

const PAGE = { pageUrl: "https://journal.example.org/posters" };
const TITLE = "Harbor posters";
const ITEM = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E";
const some = (count: number): Chosen[] =>
  Array.from({ length: count }, (_, i) => ({
    kind: "image",
    address: `https://media.example.org/p${i}.jpg`,
  }));

interface Message {
  id: string;
  params: { inputs: { url: string }[] };
}
/** An app that answers each picture by `become`. */
const app = (become: (url: string) => object = () => ({ status: "added", id: ITEM })) =>
  vi.fn(async (message: unknown) => {
    const { id, params } = message as Message;
    const outcomes = params.inputs.map((input, index) => ({ index, ...become(input.url) }));
    return { status: "ok", id, result: { outcomes } };
  });
const failure = {
  status: "failed",
  error: { code: "FETCH_FAILED", details: { reason: "http_status" } },
};

const record: LastSave = {
  id: "a",
  phase: "saving",
  kind: "pictures",
  ...describeTarget("pictures", PAGE, TITLE),
  at: 0,
  retry: { info: PAGE, title: TITLE },
};
const seen = (chosen: Chosen[], states: (State | undefined)[], connection = "connected" as const) =>
  viewFor({ last: finishedPictures(record, chosen, states).last, connection });

const MARKS = "sdqf.";
const saved: State = { kind: "saved", queued: false, item: ITEM };
const there: State = { kind: "saved", queued: false, item: ITEM, there: true };
const queued: State = { kind: "saved", queued: true };
const failed: State = { kind: "problem", reason: "not_fetchable" };

describe("several pictures", () => {
  test("go a few at a time, each as Save Image sends it, and each is told of", async () => {
    const send = app((url) => (url.endsWith("p11.jpg") ? failure : { status: "added", id: ITEM }));
    const progress = vi.fn(async () => {});
    const states = await savePictures(send, some(25), PAGE, TITLE, { progress });
    expect(send.mock.calls.map(([m]) => (m as Message).params.inputs.length)).toEqual([10, 10, 5]);
    const [first] = send.mock.calls.map(([message]) => message as Message);
    expect(first?.params.inputs[0]).toEqual({
      kind: "url",
      url: "https://media.example.org/p0.jpg",
      expect: "media",
      sourceUrl: PAGE.pageUrl,
      sourceTitle: TITLE,
    });
    expect(marksOf(states)).toBe(`${"s".repeat(11)}f${"s".repeat(13)}`);
    expect(progress).toHaveBeenCalledTimes(3);
  });

  test("an answer in another order is read by its numbers; a short one is no answer", async () => {
    const turned = async (message: unknown) => {
      const { id } = message as Message;
      const outcomes = [
        { index: 1, ...failure },
        { index: 0, status: "duplicate", id: ITEM },
      ];
      return { status: "ok", id, result: { outcomes } };
    };
    expect(marksOf(await savePictures(turned, some(2), PAGE, TITLE))).toBe("df");
    expect(await savePictures(turned, some(3), PAGE, TITLE)).toEqual(
      new Array(3).fill({ kind: "problem", reason: "bad_reply" }),
    );
  });

  test("where the app takes none, the rest are not sent", async () => {
    const send = vi.fn(async (message: unknown) => ({
      status: "error",
      id: (message as Message).id,
      error: { code: "ACCESS_DENIED", details: { reason: "not_paired" } },
    }));
    const states = await savePictures(send, some(200), PAGE, TITLE);
    expect(send).toHaveBeenCalledTimes(2);
    expect(new Set(states.map((state) => JSON.stringify(state))).size).toBe(1);
  });

  test("Stop sends no more", async () => {
    const stop = new AbortController();
    const send = app();
    const states = await savePictures(send, some(100), PAGE, TITLE, {
      signal: stop.signal,
      progress: async () => stop.abort(),
    });
    expect(states.filter((state) => state !== undefined)).toHaveLength(2 * TOGETHER);
  });

  test("a host that never answers is told as such", async () => {
    const states = await savePictures(() => new Promise(() => {}), some(1), PAGE, TITLE, {
      timeoutMs: 10,
    });
    expect(states).toEqual([{ kind: "problem", reason: "timeout" }]);
  });

  test("only what is a web address comes out of a message", () => {
    expect(
      chosenFrom([
        { kind: "image", address: "https://a.example/p.jpg" },
        { kind: "image", address: "javascript:alert(1)" },
        { kind: "page", address: "https://a.example/" },
        null,
        7,
      ]),
    ).toEqual([{ kind: "image", address: "https://a.example/p.jpg" }]);
    expect(chosenFrom("x")).toEqual([]);
  });
});

describe("what the panel says", () => {
  test("while they are on their way", () => {
    const last: LastSave = {
      ...record,
      chosen: { what: "picture", marks: "ssf.......", again: [] },
    };
    expect(viewFor({ last, connection: "connected" })).toMatchObject({
      title: "Saving 10 pictures",
      progress: 0.3,
      actions: ["stop"],
      row: { name: TITLE, detail: "journal.example.org · 10 pictures" },
    });
  });

  test.each<[string, (State | undefined)[], string, string[], string[]]>([
    ["all", [saved, saved], "Saved 2 pictures", ["They are in your Inbox in Squurl."], ["show"]],
    ["one", [saved], "Saved 1 picture", ["It is in your Inbox in Squurl."], ["show"]],
    [
      "some were there",
      [saved, there, saved],
      "Saved 3 pictures",
      ["They are in your Inbox in Squurl.", "1 of them was in Squurl already."],
      ["show"],
    ],
    [
      "all were there",
      [there, there],
      "Saved 2 pictures",
      ["They were in Squurl already."],
      ["show"],
    ],
    [
      "some failed",
      [saved, failed, failed],
      "Saved 1 of 3 pictures",
      [
        "It is in your Inbox in Squurl.",
        "2 could not be saved. The site did not send them. They may need you to be signed in, or they may have moved.",
      ],
      ["show", "retry"],
    ],
    ["all failed", [failed], "Could not save this picture", [REASON_LINES.site], ["retry"]],
    [
      "stopped",
      [saved, undefined],
      "Saved 1 of 2 pictures",
      ["It is in your Inbox in Squurl.", "Stopped before the rest."],
      ["show"],
    ],
    ["stopped at once", [undefined], "Nothing was saved", ["Stopped before the first one."], []],
    [
      "kept for later",
      [queued, queued],
      "Saved for later",
      ["Squurl is open. It adds these to your Inbox by itself."],
      ["open"],
    ],
  ])("%s", (_, states, title, lines, actions) => {
    expect(seen(some(states.length), states)).toMatchObject({ title, lines, actions });
  });

  test("videos are called by their name, and both together items", () => {
    const [image] = some(1) as [Chosen];
    const video: Chosen = { kind: "video", address: "https://media.example.org/loop.mp4" };
    expect(whatOf([video, video])).toBe("video");
    expect(whatOf([image, video])).toBe("item");
    expect(seen([image, video], [saved, saved]).title).toBe("Saved 2 items");
  });

  test("Show in Squurl shows one that is new, and Try Again has only those that failed", () => {
    const other = ITEM.replace("4E", "4F");
    const chosen = some(3);
    const { last, state } = finishedPictures(record, chosen, [
      there,
      { ...saved, item: other },
      failed,
    ]);
    expect(last).toMatchObject({ phase: "saved", item: other, reason: "not_fetchable" });
    expect(last.chosen?.again).toEqual([{ ...chosen[2], reason: "not_fetchable" }]);
    // The button keeps a mark for the one that failed.
    expect(state).toEqual(failed);
  });

  test("the wall's bar counts each picture once, in every mix", () => {
    expect(tally("sssdf")).toBe(
      "3 saved to your Inbox, 1 was in Squurl already. 1 could not be saved.",
    );
    expect(tally("ss")).toBe("2 saved to your Inbox.");
    expect(tally("ddd")).toBe("3 were in Squurl already.");
    expect(tally("ff")).toBe("2 could not be saved.");
    expect(tally("qsf.")).toBe(
      "1 saved to your Inbox, 1 saved for later. 1 could not be saved, 1 was not sent.",
    );
    for (let mix = 1; mix < 4 ** 5; mix += 1) {
      const marks = Array.from(MARKS, (mark, at) => mark.repeat(Math.floor(mix / 4 ** at) % 4));
      const numbers = tally(marks.join("")).match(/\d+/g) ?? [];
      expect(numbers.reduce((sum, n) => sum + Number(n), 0)).toBe(marks.join("").length);
    }
  });

  test("why one failed is said of that one", () => {
    expect(whyFailed("not_fetchable")).toBe(REASON_LINES.site);
    expect(whyFailed("file_too_large")).toBe(REASON_LINES.fileTooLarge);
    expect(whyFailed("not_paired")).toBe("Turn on this browser in Squurl’s Settings.");
  });

  test("a worker stopped by the browser loses none of what is known", () => {
    const last: LastSave = { ...record, chosen: { what: "picture", marks: "ss..", again: [] } };
    expect(finished(last, { kind: "problem", reason: "timeout" })).toMatchObject({
      phase: "saved",
      chosen: { marks: "ss..", stopped: true },
    });
  });
});

test("what storage gives back is read again, and what is not whole is nothing", () => {
  const whole = finishedPictures(record, some(2), [saved, failed]).last;
  expect(readSession({ [SESSION.last]: whole }).last).toEqual(whole);
  for (const chosen of [
    undefined,
    7,
    { what: "x", marks: "s", again: [] },
    { what: "item", marks: "<" },
  ]) {
    expect(readSession({ [SESSION.last]: { ...whole, chosen } }).last).toBeUndefined();
  }
});
