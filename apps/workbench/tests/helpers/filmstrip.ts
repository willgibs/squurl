import { mkdirSync, writeFileSync } from "node:fs";
import type { Page } from "@playwright/test";

export const FRACTIONS = [0, 0.25, 0.5, 0.75, 1] as const;

export interface Filmstrip {
  /** One PNG per fraction, in order. */
  frames: Buffer[];
  /** All frames side by side with percentage labels. */
  sheet: Buffer;
  /** How many animations were paused. */
  animations: number;
}

/**
 * Pauses every running animation (CSS animations, transitions, WAAPI) on the page and captures
 * `selector` at 0, 25, 50, 75 and 100 percent of each animation's duration (delay included;
 * infinite animations use one iteration).
 *
 * Animations that finish before the helper sees them are gone from `document.getAnimations()`,
 * so start the motion in `trigger` (a click, a keypress) and let the helper pause it straight
 * after. Throws when nothing is animating, so a silent still never passes for a filmstrip.
 * Do not run it under `animations: "disabled"` or emulated reduced motion that removes the
 * animation.
 */
export async function captureFilmstrip(
  page: Page,
  opts: {
    selector?: string;
    trigger?: () => Promise<void>;
    /** Write frames and sheet to this directory (created if missing), using this base name. */
    save?: { dir: string; name: string };
    dark?: boolean;
  } = {},
): Promise<Filmstrip> {
  const target = page.locator(opts.selector ?? "#storybook-root");
  await opts.trigger?.();

  const animations = await page.evaluate(() => {
    const all = document.getAnimations();
    for (const a of all) a.pause();
    return all.length;
  });
  if (animations === 0) {
    throw new Error("captureFilmstrip: no running animations; start one in `trigger`");
  }

  const frames: Buffer[] = [];
  for (const fraction of FRACTIONS) {
    await page.evaluate((f) => {
      for (const a of document.getAnimations()) {
        const t = a.effect?.getComputedTiming();
        const delay = Number(t?.delay ?? 0);
        const duration = typeof t?.duration === "number" ? t.duration : 0;
        a.currentTime = delay + duration * f;
      }
    }, fraction);
    // Two frames so the compositor has presented the seeked state.
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
    frames.push(await target.screenshot({ animations: "allow" }));
  }

  const sheet = await composeSheet(page, frames, opts.dark ?? false);
  if (opts.save) {
    mkdirSync(opts.save.dir, { recursive: true });
    frames.forEach((f, i) => {
      const pct = String(Math.round((FRACTIONS[i] ?? 0) * 100)).padStart(3, "0");
      writeFileSync(`${opts.save?.dir}/${opts.save?.name}--${pct}.png`, f);
    });
    writeFileSync(`${opts.save.dir}/${opts.save.name}--strip.png`, sheet);
  }
  return { frames, sheet, animations };
}

async function composeSheet(page: Page, frames: Buffer[], dark: boolean): Promise<Buffer> {
  const sheetPage = await page.context().newPage();
  const cells = frames
    .map(
      (f, i) =>
        `<figure><img src="data:image/png;base64,${f.toString("base64")}"><figcaption>${Math.round((FRACTIONS[i] ?? 0) * 100)}%</figcaption></figure>`,
    )
    .join("");
  await sheetPage.setContent(
    `<style>
      body{margin:0;padding:12px;display:flex;gap:12px;align-items:flex-start;width:max-content;
        background:${dark ? "#000" : "#fff"};color:${dark ? "#bbb" : "#555"};
        font:11px -apple-system,Helvetica,Arial,sans-serif}
      figure{margin:0;text-align:center}
      img{display:block;outline:1px dashed #8888}
      figcaption{margin-top:4px}
    </style>${cells}`,
  );
  await sheetPage.evaluate(() =>
    Promise.all([...document.images].map((i) => i.decode())).then(() => undefined),
  );
  const sheet = await sheetPage.screenshot({ fullPage: true });
  await sheetPage.close();
  return sheet;
}
