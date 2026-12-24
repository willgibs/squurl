// Reading a whole page, with a page and a browser that are only numbers.
import { describe, expect, test } from "vitest";
import { STEP } from "./in-page.ts";
import { type LastSave, readSession, SESSION } from "./last-save.ts";
import { viewFor } from "./popup-view.ts";
import {
  deepest,
  Ended,
  MAX_PIXELS,
  MAX_SIDE,
  type PageReader,
  readPage,
  sharpness,
} from "./whole-page.ts";

interface Fake {
  tall: number;
  grow?: number;
  width?: number;
  density?: number;
  /** Answers instead of the page at the nth step of a kind. */
  odd?: (step: number, n: number) => number[] | Error | undefined;
  capture?: (n: number) => void;
  front?: () => boolean;
}
const HEIGHT = 700;

function fake({ tall, grow = 0, width = 1000, density = 2, odd, capture, front }: Fake) {
  const steps: number[] = [];
  const stop = new AbortController();
  let [top, clock, pictures] = [0, 0, 0];
  const times: number[] = [];
  const reader: PageReader = {
    signal: stop.signal,
    now: () => clock,
    wait: async (ms) => {
      clock += ms;
    },
    inFront: async () => front?.() ?? true,
    progress: () => {},
    capture: async () => {
      times.push(clock);
      capture?.(++pictures);
      return new Blob(["x"]);
    },
    run: async (step, at) => {
      steps.push(step);
      const other = odd?.(step, steps.filter((s) => s === step).length);
      if (other instanceof Error) throw other;
      if (other !== undefined) return other;
      if (step === 0) return [0, 0, 0, width, HEIGHT, width, HEIGHT, density, tall, 0];
      if (step === 1) {
        if (at + HEIGHT >= tall - 1) tall += grow;
        top = Math.min(at, tall - HEIGHT);
        return [top, tall, top >= tall - HEIGHT - 1 ? 1 : 0];
      }
      return [1];
    },
  };
  return { reader, steps, stop, times };
}
const why = (reading: Promise<unknown>) =>
  reading.then(
    () => "read",
    (error) => (error instanceof Ended ? error.why : String(error)),
  );

describe("reading a page", () => {
  test("goes down by less than a window, to the very end, two pictures a second", async () => {
    const { reader, steps, times } = fake({ tall: 3000 });
    const read = await readPage(reader);
    const at = read.strips.map((strip) => strip.at);
    expect(at).toEqual([0, 692, 1384, 2076, 2300]);
    expect(read.end).toBe(3000);
    expect(read.extent).toEqual({});
    expect(steps.at(-1)).toBe(STEP.end);
    for (const [i, time] of times.slice(2).entries()) {
      expect(time - (times[i] as number)).toBeGreaterThan(1000);
    }
  });

  test("a page with an end is read to it, however many windows that is", async () => {
    const { reader } = fake({ tall: 40_000 });
    const read = await readPage(reader);
    expect(read.end).toBe(40_000);
    expect(read.extent).toEqual({});
  });

  test("a page that grows is followed for 20 windows; one that ends beyond the limits is cut", async () => {
    const endless = await readPage(fake({ tall: 1500, grow: 1500 }).reader);
    expect([endless.end, endless.extent]).toEqual([20 * HEIGHT, { screens: 20 }]);
    const long = await readPage(fake({ tall: 200_000 }).reader);
    expect(long.end).toBe(MAX_SIDE);
    expect(long.extent).toEqual({ screens: Math.floor(MAX_SIDE / HEIGHT) });
    // It is never cut shorter than it was at first.
    const both = await readPage(fake({ tall: 21_000, grow: 1500 }).reader);
    expect(both.end).toBe(21_000);
  });

  test("everything is put back whatever happens, and what happened is said", async () => {
    const cases: [Fake, string][] = [
      [{ tall: 3000, odd: (s, n) => (s === 1 && n === 2 ? [] : undefined) }, "page_left"],
      [{ tall: 3000, odd: (s) => (s === 1 ? new Error("gone") : undefined) }, "page_left"],
      [{ tall: 3000, odd: (s) => (s === STEP.taken ? [0] : undefined) }, "page_moved"],
      [{ tall: 3000, odd: (s) => (s === STEP.stands ? [0] : undefined) }, "page_moved"],
      [{ tall: 3000, odd: (s, n) => (s === 1 && n > 1 ? [5, 3000, 0] : undefined) }, "page_moved"],
      [
        {
          tall: 3000,
          capture: () => {
            throw new Error("no");
          },
        },
        "capture_refused",
      ],
    ];
    for (const [page, reason] of cases) {
      const { reader, steps } = fake(page);
      expect(await why(readPage(reader))).toBe(reason);
      expect(steps.at(-1)).toBe(STEP.end);
    }
    let looks = 0;
    const away = fake({ tall: 3000, front: () => ++looks < 6 });
    expect(await why(readPage(away.reader))).toBe("page_left");
    expect(away.steps.at(-1)).toBe(STEP.end);
    const web = fake({ tall: 3000, odd: (s) => (s === 0 ? new Error("gallery") : undefined) });
    expect(await why(readPage(web.reader))).toBe("capture_refused");
  });

  test("a third picture in a second is refused once and taken again", async () => {
    const { reader } = fake({
      tall: 1000,
      capture: (n) => {
        if (n === 1) throw new Error("MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND");
      },
    });
    expect((await readPage(reader)).strips).toHaveLength(2);
  });

  test("Stop ends it at the next step", async () => {
    const page = fake({ tall: 9000, capture: (n) => n === 3 && page.stop.abort() });
    expect(await why(readPage(page.reader))).toBe("stopped");
    expect(page.steps.at(-1)).toBe(STEP.end);
  });
});

test("the sharpness steps down before the height does, and never below one", () => {
  expect(sharpness(1000, 5000, 2)).toBe(2);
  const less = sharpness(1440, 30_000, 2);
  expect(less).toBeLessThan(2);
  expect(1440 * 30_000 * less * less).toBeLessThanOrEqual(MAX_PIXELS + 1);
  expect(sharpness(1440, 90_000, 2)).toBe(1);
  expect(sharpness(1440, 90_000, 0.9)).toBe(0.9);
  expect(deepest({ width: 1440, density: 2 })).toBe(MAX_SIDE);
  expect(deepest({ width: 2500, density: 2 })).toBe(MAX_PIXELS / 2500);
});

describe("what the panel says", () => {
  const THUMB = "data:image/jpeg;base64,/9j/AAAA";
  const whole = (extent?: LastSave["extent"], phase: LastSave["phase"] = "saved"): LastSave => ({
    id: "a",
    phase,
    kind: "whole",
    name: "Spring type",
    site: "journal.example.org",
    address: "https://journal.example.org/",
    at: 0,
    retry: { info: {} },
    ...(extent && { extent }),
  });
  const lines = (extent?: LastSave["extent"], phase?: LastSave["phase"]) =>
    viewFor({ last: whole(extent, phase), connection: "connected" }).lines;

  test("how much of the page the picture holds", () => {
    expect(lines()).toEqual(["A picture of the whole page is in your Inbox."]);
    expect(lines({ screens: 20 })).toEqual(["Saved the first 20 screens. The page goes on."]);
    expect(lines({ screens: 1 })).toEqual(["Saved the first screen. The page goes on."]);
    expect(lines({ only: "part" })).toEqual([
      "The picture holds the part of the page that scrolls.",
    ]);
    expect(lines({ only: "window" })).toEqual([
      "This page does not scroll as one. The picture holds what the tab shows.",
    ]);
    expect(lines({ wide: true })).toEqual([
      "The page is wider than the window. What is beside it was left out.",
    ]);
    expect(lines({ screens: 20 }, "queued")).toHaveLength(2);
  });

  test("while it runs: how far, the top of the page, Stop, and the rows at rest", () => {
    const reading = { name: "Spring type", done: 4, of: 12, thumb: THUMB };
    expect(viewFor({ last: whole(), connection: "connected", reading })).toMatchObject({
      title: "Capturing the whole page",
      rows: "off",
      row: { name: "Spring type", detail: "Screen 4 of 12", thumb: THUMB },
      progress: 4 / 12,
      actions: ["stop"],
    });
  });

  test("what storage gives back is checked", () => {
    const read = (reading: unknown) => readSession({ [SESSION.reading]: reading }).reading;
    expect(read({ name: "a", done: 1, of: 2, thumb: "https://a.example/x.png" })).toEqual({
      name: "a",
      done: 1,
      of: 2,
    });
    for (const odd of [null, "x", { done: 1, of: 2 }, { name: "a", done: -1, of: 2 }]) {
      expect(read(odd)).toBeUndefined();
    }
    const last = { ...whole(), extent: { screens: "20", only: "all", wide: 1 } };
    expect(readSession({ [SESSION.last]: last }).last?.extent).toEqual({});
  });
});
