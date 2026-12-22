import { mkdirSync, writeFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";
import { type ActionName, BUDGETS, judge } from "./judge.ts";

// `just bench clicks`: how fast the interface answers each common action, in headless WebKit
// (the engine of the app's web view) against the built workbench, on the mock core with 10,000
// items (App/Bench). Each time runs from the input event (its own timestamp, on the page's
// clock) to the end of the first frame drawn with the answer: a requestAnimationFrame callback
// that sees the answer in the page, then a message posted from it, which runs after that frame's
// style, layout and paint. The actions run in rotation, round after round, so a moment of load
// falls on all of them alike; the median of each is judged against its budget in judge.ts.
// The mock core answers in the page, so its own work is in the times; the real core's is not.
//   SQUURL_BENCH_REPORT=1   print the table and never fail (`just bench report`)

const STORY = "app-bench--library";
const WARMUP = 2;
const ROUNDS = 15;
const WIDE = { width: 1280, height: 800 };
/** Under 832 the Inspector is hidden and Cmd+I shows it beside the picture. */
const NARROW = { width: 800, height: 800 };
const WORD = "dusk";

interface AnswerProbe {
  /** Waits for the next input event `starts` accepts, then for a frame where `answered`. */
  arm(answered: () => boolean, starts?: (e: Event) => boolean): void;
  /** Milliseconds from that input to the end of the frame drawn with the answer. */
  result(): Promise<number>;
  /** The first element with this role and accessible name (aria-label or aria-labelledby). */
  named(role: string, name: string): Element | null;
  /** The titles the palette's Items group lists, in order. */
  paletteItems(): string[];
  /** What the last pointer press landed on, and where. */
  pressed(): string;
}
declare global {
  interface Window {
    __answer?: AnswerProbe;
  }
}

/** Installed before the page's own scripts, so its listeners run first. */
function installProbe(): void {
  const LIMIT = 5000;
  interface Armed {
    answered: () => boolean;
    starts: (e: Event) => boolean;
    at: number;
    t0?: number;
    done: Promise<number>;
    settle: (v: number | Error) => void;
  }
  let armed: Armed | null = null;
  let pressed = "";
  const onInput = (e: Event) => {
    if (e instanceof PointerEvent && e.type === "pointerdown") {
      const t = e.target as Element | null;
      pressed = `${t?.tagName}.${t?.className} at ${e.clientX},${e.clientY}`;
    }
    const a = armed;
    if (!a || a.t0 !== undefined || !a.starts(e)) return;
    const now = performance.now();
    // The event's own time when it is on the page's clock, else the time it reached us.
    a.t0 = e.timeStamp > 0 && e.timeStamp <= now && now - e.timeStamp < 1000 ? e.timeStamp : now;
    if (a.answered()) a.settle(new Error("the answer was there before the input"));
  };
  for (const type of ["pointerdown", "mousedown", "keydown"]) {
    addEventListener(type, onInput, { capture: true });
  }
  const channel = new MessageChannel();
  let afterFrame: (() => void) | null = null;
  channel.port1.onmessage = () => {
    const run = afterFrame;
    afterFrame = null;
    run?.();
  };
  const tick = () => {
    const a = armed;
    if (!a) return;
    const now = performance.now();
    if (a.t0 === undefined) {
      if (now - a.at > LIMIT) return a.settle(new Error("no input reached the page"));
    } else if (a.answered()) {
      const t0 = a.t0;
      afterFrame = () => a.settle(performance.now() - t0);
      channel.port2.postMessage(null);
      return;
    } else if (now - a.t0 > LIMIT) {
      return a.settle(new Error(`no answer within ${LIMIT} ms`));
    }
    requestAnimationFrame(tick);
  };
  const nameOf = (el: Element) => {
    const by = el.getAttribute("aria-labelledby");
    return (
      el.getAttribute("aria-label") ??
      (by ? by.split(" ").map((id) => document.getElementById(id)?.textContent ?? "") : []).join(
        " ",
      )
    ).trim();
  };
  window.__answer = {
    arm(answered, starts = () => true) {
      if (armed) throw new Error("armed twice");
      if (answered()) throw new Error("the answer was there before the input");
      let settle: Armed["settle"] = () => {};
      const done = new Promise<number>((resolve, reject) => {
        settle = (v) => (v instanceof Error ? reject(v) : resolve(v));
      });
      armed = { answered, starts, at: performance.now(), done, settle };
      requestAnimationFrame(tick);
    },
    async result() {
      const a = armed;
      if (!a) throw new Error("not armed");
      try {
        return await a.done;
      } finally {
        armed = null;
      }
    },
    named(role, name) {
      for (const el of document.querySelectorAll(`[role='${role}']`)) {
        if (nameOf(el) === name) return el;
      }
      return null;
    },
    pressed: () => pressed,
    paletteItems() {
      for (const g of document.querySelectorAll("[data-palette] [role='group']")) {
        if (nameOf(g) === "Items") {
          return [...g.querySelectorAll(".sq-palette-title")].map((t) => t.textContent ?? "");
        }
      }
      return [];
    },
  };
}

const card = (page: Page, idx: number) => page.locator(`.sq-grid [data-idx='${idx}']`);

async function centerOf(page: Page, idx: number): Promise<{ x: number; y: number }> {
  const box = await card(page, idx).boundingBox();
  const size = page.viewportSize();
  if (!box || !size) throw new Error(`card ${idx} is not laid out`);
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  if (at.x > size.width || at.y > size.height) throw new Error(`card ${idx} is out of view`);
  return at;
}

/** The grid scrolled back to its first row (the focused view and a resize can move it). */
async function toTop(page: Page): Promise<void> {
  await steady(page);
  await page.evaluate(() => {
    for (let el = document.querySelector(".sq-grid"); el; el = el.parentElement) el.scrollTop = 0;
  });
  await steady(page);
}

/**
 * Until the grid has held still for ten frames: nothing animates and no card or scroll moves. A
 * resize changes the columns a few frames later in WebKit, then the cards fly to their new places
 * and the grid scrolls to keep its anchor card in view, so a card measured before that is gone
 * by the click.
 */
async function steady(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        let last = "";
        let still = 0;
        const look = () => {
          const grid = document.querySelector(".sq-grid");
          const cards = [...document.querySelectorAll<HTMLElement>(".sq-grid [data-idx]")]
            .slice(0, 12)
            .map((c) => {
              const r = c.getBoundingClientRect();
              return `${c.dataset.idx}:${r.x},${r.y},${r.width}`;
            });
          const now = `${innerWidth} ${grid?.scrollTop} ${grid?.clientWidth} ${cards.join(" ")}`;
          const moving = document
            .getAnimations()
            .some(
              (a) => a.playState === "running" && a.effect?.getTiming().iterations !== Infinity,
            );
          still = now === last && !moving ? still + 1 : 0;
          last = now;
          if (still >= 10) done();
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }),
  );
}

/** Until nothing animates (an endless animation aside) and two more frames have been drawn. */
async function settle(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      document
        .getAnimations()
        .every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity),
    undefined,
    { polling: "raf" },
  );
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
}

/** Back to the grid at rest: nothing open over it and nothing selected. */
async function backToGrid(page: Page): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    const open = await page.evaluate(
      () =>
        !!document.querySelector(
          ".sq-morph[role='dialog'], .sq-settings, [role='menu'], [data-palette][data-open], .sq-grid [aria-selected='true']",
        ),
    );
    if (!open) break;
    await page.keyboard.press("Escape");
    await settle(page);
  }
  await page.mouse.move(4, WIDE.height - 4);
  await settle(page);
}

/** The cards a click at their centre would reach (in view, not under the toolbar), in order. */
const reachable = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".sq-grid [data-idx]")]
      .filter((c) => {
        const r = c.getBoundingClientRect();
        const y = r.top + r.height / 2;
        const hit = document.elementFromPoint(r.left + r.width / 2, y);
        return y < innerHeight && hit?.closest("[data-idx]") === c;
      })
      .map((c) => Number(c.dataset.idx))
      .sort((a, b) => a - b),
  );

const total = (page: Page) =>
  page.evaluate(() => window.__squurlShell?.grid?.controller.total ?? -1);

/** Arms the probe in the page, gives the input, and returns the time. */
async function time<A = undefined>(
  page: Page,
  name: ActionName,
  arm: (arg: A) => void,
  input: () => Promise<void>,
  arg?: A,
): Promise<number> {
  await page.evaluate(arm as (a: unknown) => void, arg);
  await input();
  try {
    return await page.evaluate(() => (window.__answer as AnswerProbe).result());
  } catch (e) {
    // What the page showed, so a missing answer can be told from a wrong predicate.
    const shown = await page.evaluate(() =>
      JSON.stringify({
        dialogs: [...document.querySelectorAll("[role='dialog']")].map((d) => d.className),
        menus: document.querySelectorAll("[role='menu']").length,
        selected: document.querySelectorAll(".sq-grid [aria-selected='true']").length,
        focus: `${document.activeElement?.tagName}.${document.activeElement?.className}`,
        pressed: window.__answer?.pressed(),
      }),
    );
    throw new Error(`${BUDGETS[name].label}: ${(e as Error).message}; the page: ${shown}`);
  }
}

/** One round: every action once, each from the state the one before it left. */
async function round(page: Page, n: number): Promise<Partial<Record<ActionName, number>>> {
  const out: Partial<Record<ActionName, number>> = {};
  const k = 2 + (n % 6); // a different card each round, all in the first rows
  await toTop(page);
  let at = await centerOf(page, k);

  out.focusOpen = await time(
    page,
    "focusOpen",
    () =>
      window.__answer?.arm(
        () => !!document.querySelector(".sq-morph[role='dialog']"),
        // The second press of the double-click, which the grid answers.
        (e) => e.type === "mousedown" && (e as MouseEvent).detail >= 2,
      ),
    () => page.mouse.dblclick(at.x, at.y),
  );
  await settle(page);
  out.focusNext = await time(
    page,
    "focusNext",
    () => {
      const shown = () =>
        `${document.querySelector(".sq-focus-count")?.textContent}|${(document.querySelector(".sq-shell-inspector-title") as HTMLTextAreaElement | null)?.value}`;
      const before = shown();
      window.__answer?.arm(() => shown() !== before);
    },
    () => page.keyboard.press("ArrowRight"),
  );
  await settle(page);
  out.focusClose = await time(
    page,
    "focusClose",
    () => window.__answer?.arm(() => !document.querySelector(".sq-morph[role='dialog']")),
    () => page.keyboard.press("Escape"),
  );
  await backToGrid(page);

  // The grid may have scrolled to the item the focused view showed last.
  await toTop(page);
  at = await centerOf(page, k);
  out.cardMenu = await time(
    page,
    "cardMenu",
    () => window.__answer?.arm(() => !!document.querySelector("[role='menu']")),
    () => page.mouse.click(at.x, at.y, { button: "right" }),
  );
  await backToGrid(page);

  out.paletteOpen = await time(
    page,
    "paletteOpen",
    () => window.__answer?.arm(() => !!document.querySelector("[data-palette][data-open]")),
    () => page.keyboard.press("ControlOrMeta+k"),
  );
  await settle(page);
  out.paletteLetter = await time(
    page,
    "paletteLetter",
    () =>
      window.__answer?.arm(
        () =>
          (document.querySelector("[data-palette] input") as HTMLInputElement | null)?.value ===
          "d",
      ),
    () => page.keyboard.press("d"),
  );
  const expected = JSON.stringify(await page.evaluate((w) => window.__benchMock?.titles(w), WORD));
  out.paletteWord = await time(
    page,
    "paletteWord",
    (want: string) => {
      window.__answer?.arm(
        () => JSON.stringify(window.__answer?.paletteItems()) === want,
        (e) => e.type === "keydown" && (e as KeyboardEvent).key === "k",
      );
    },
    () => page.keyboard.type(WORD.slice(1)),
    expected,
  ).catch(async (e: Error) => {
    throw new Error(
      `${e.message} (listed ${await page.evaluate(() => JSON.stringify(window.__answer?.paletteItems()))}, wanted ${expected})`,
    );
  });
  await backToGrid(page);

  const all = await total(page);
  const link = page
    .getByRole("navigation", { name: "Collections" })
    .getByRole("link")
    .nth(n % 2);
  out.collection = await time(
    page,
    "collection",
    () => {
      const before = window.__squurlShell?.grid?.controller.total;
      window.__answer?.arm(
        () =>
          window.__squurlShell?.grid?.controller.total !== before &&
          !!document.querySelector(".sq-grid [data-idx='0']"),
      );
    },
    () => link.click(),
  );
  await settle(page);
  await page.getByRole("link", { name: "All", exact: true }).click();
  await expect.poll(() => total(page)).toBe(all);
  await backToGrid(page);

  // From card 0 to the last card wholly in view.
  await toTop(page);
  await card(page, 0).click();
  const last = await page.evaluate(() =>
    Math.max(
      ...[...document.querySelectorAll<HTMLElement>(".sq-grid [data-idx]")]
        .filter((c) => c.getBoundingClientRect().bottom < innerHeight)
        .map((c) => Number(c.dataset.idx)),
    ),
  );
  const end = await centerOf(page, last);
  out.selectRange = await time(
    page,
    "selectRange",
    (want: number) => {
      window.__answer?.arm(
        () => document.querySelectorAll(".sq-grid [aria-selected='true']").length === want,
        (e) => e.type === "pointerdown" || e.type === "mousedown",
      );
    },
    async () => {
      await page.keyboard.down("Shift");
      await page.mouse.click(end.x, end.y);
      await page.keyboard.up("Shift");
    },
    last + 1,
  );
  await backToGrid(page);

  out.settings = await time(
    page,
    "settings",
    () => window.__answer?.arm(() => !!window.__answer?.named("dialog", "Settings")),
    () => page.keyboard.press("ControlOrMeta+,"),
  );
  await backToGrid(page);

  await page.setViewportSize(NARROW);
  await page.waitForFunction((w) => innerWidth === w, NARROW.width);
  await toTop(page);
  // Two columns of wider cards here: card k may be below the fold.
  const near = await reachable(page);
  at = await centerOf(page, near[n % near.length] as number);
  await page.mouse.dblclick(at.x, at.y);
  await page.waitForFunction(() => !!document.querySelector(".sq-morph[role='dialog']"));
  await settle(page);
  out.inspector = await time(
    page,
    "inspector",
    () => {
      // Its animation starts at opacity 0. WebKit's checkVisibility({ opacityProperty }) can read
      // 0 for the whole 280 ms of it, while the computed style has the frame's own opacity.
      const shown = () => {
        const el = document.querySelector<HTMLElement>(".sq-shell-inspector");
        if (!el?.checkVisibility()) return false;
        const style = getComputedStyle(el);
        return style.visibility !== "hidden" && Number(style.opacity) > 0;
      };
      window.__answer?.arm(shown, (e) => e.type === "keydown" && (e as KeyboardEvent).key === "i");
    },
    () => page.keyboard.press("ControlOrMeta+i"),
  );
  // The choice is remembered: hidden again for the next round.
  await page.keyboard.press("ControlOrMeta+i");
  await backToGrid(page);
  await page.setViewportSize(WIDE);
  await page.waitForFunction((w) => innerWidth === w, WIDE.width);
  await settle(page);
  return out;
}

test("each common action answers within its budget", async ({ page, browserName }) => {
  test.setTimeout(15 * 60_000);
  const before = loadavg()[0] as number;
  await page.setViewportSize(WIDE);
  await page.addInitScript(installProbe);
  await openStory(page, STORY);
  // Some of the 10,000 are hidden or in the Trash: All shows the rest.
  await expect.poll(() => total(page)).toBeGreaterThan(9_000);
  await settle(page);

  const samples: Partial<Record<ActionName, number[]>> = {};
  for (let n = 0; n < WARMUP + ROUNDS; n += 1) {
    const got = await round(page, n);
    if (n < WARMUP) continue;
    for (const [name, ms] of Object.entries(got) as [ActionName, number][]) {
      samples[name] = [...(samples[name] ?? []), ms];
    }
  }

  const verdict = judge({
    samples,
    load: { before, after: loadavg()[0] as number },
    cores: cpus().length,
    report: !!process.env.SQUURL_BENCH_REPORT,
    heading: `How fast the interface answers, in ms from the input to the frame drawn with the answer (headless ${browserName}, 10,000 items on the mock core, median of ${ROUNDS} rounds in rotation)`,
  });
  console.log(`\n${verdict.text}\n`);
  mkdirSync(new URL("../../../../bench/", import.meta.url), { recursive: true });
  writeFileSync(
    new URL("../../../../bench/clicks.json", import.meta.url),
    `${JSON.stringify({ browser: browserName, rounds: ROUNDS, outcome: verdict.outcome, rows: verdict.rows.map((r) => ({ ...r, samples: r.samples.map((x) => Math.round(x * 10) / 10) })) }, null, 2)}\n`,
  );
  expect(verdict.outcome, verdict.text).not.toBe("fail");
});
