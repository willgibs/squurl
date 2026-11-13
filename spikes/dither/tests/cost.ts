// Cost: frame times for simultaneous reveals (three techniques) and the theme
// dissolve (two techniques), headless, both engines, DPR 2.
// node tests/cost.ts [--runs 5] [--out results.json]
import { chromium, webkit, type BrowserType, type Page } from "playwright";
import { writeFile } from "node:fs/promises";
import { serve } from "./harness.ts";

const args = process.argv.slice(2);
const runs = Number(args[args.indexOf("--runs") + 1] || 5) || 5;
const outIdx = args.indexOf("--out");
const out = outIdx >= 0 ? args[outIdx + 1] : undefined;

function stats(d: number[]) {
  const s = [...d].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))] ?? 0;
  const median = q(0.5);
  return {
    frames: s.length,
    mean: s.reduce((a, b) => a + b, 0) / Math.max(1, s.length),
    p50: median,
    p95: q(0.95),
    max: s[s.length - 1] ?? 0,
    // A frame "drops" when its delta is over 1.5 vsync intervals.
    dropped: s.filter((x) => x > median * 1.5).length,
  };
}

const { server, url } = await serve();
const rows: Record<string, unknown>[] = [];
const fmt = (n: number) => n.toFixed(1).padStart(6);

async function newPage(type: BrowserType, path: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const browser = await type.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.error(e.message));
  await page.goto(`${url}${path}`);
  await page.waitForSelector("html[data-ready]", { timeout: 60000 });
  return { page, close: () => browser.close() };
}

for (const [engine, type] of [["webkit", webkit], ["chromium", chromium]] as const) {
  for (const count of [60, 240]) {
    for (const tech of ["none", "css&format=svg", "css", "css&layer=img", "canvas", "filter&format=svg"]) {
      const { page, close } = await newPage(type, `/demo/bench.html?tech=${tech}&count=${count}`);
      const r = await page.evaluate((n) => (window as unknown as { __bench: (n: number) => Promise<{ deltas: number[]; work: number[]; script: number[] }> }).__bench(n), runs);
      await close();
      const st = stats(r.deltas);
      const work = r.work.reduce((a, b) => a + b, 0) / r.work.length;
      const script = r.script.reduce((a, b) => a + b, 0) / r.script.length;
      rows.push({ engine, kind: "reveal", tech, count, ...st, workMs: work, scriptMs: script });
      console.log(`${engine.padEnd(8)} reveal x${String(count).padEnd(3)} ${tech.padEnd(18)} frames ${String(st.frames).padStart(4)} mean${fmt(st.mean)} p95${fmt(st.p95)} max${fmt(st.max)} dropped ${String(st.dropped).padStart(3)}  wall${fmt(work)}ms script${fmt(script)}ms`);
    }
  }
  for (const mode of ["instant", "view-transition&format=svg", "view-transition", "overlay"]) {
    const { page, close } = await newPage(type, `/demo/dissolve.html?mode=${mode}`);
    const r = await page.evaluate(async ({ mode, runs }) => {
      const deltas: number[] = [];
      const walls: number[] = [];
      for (let i = 0; i < runs; i++) {
        const stamps: number[] = [];
        let on = true;
        const loop = (t: number) => {
          stamps.push(t);
          if (on) requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
        await new Promise((r) => setTimeout(r, 50));
        const t0 = performance.now();
        const d = (window as unknown as { __dissolve: (m: string) => { finished: Promise<void> } }).__dissolve(mode.split("&")[0] ?? mode);
        await d.finished;
        walls.push(performance.now() - t0);
        await new Promise((r) => setTimeout(r, mode === "instant" ? 480 : 50));
        on = false;
        await new Promise((r) => setTimeout(r, 50));
        deltas.push(...stamps.slice(1).map((t, j) => t - (stamps[j] ?? t)));
      }
      return { deltas, walls };
    }, { mode, runs });
    await close();
    const st = stats(r.deltas);
    const wall = r.walls.reduce((a, b) => a + b, 0) / r.walls.length;
    rows.push({ engine, kind: "dissolve", tech: mode, ...st, workMs: wall });
    console.log(`${engine.padEnd(8)} dissolve      ${mode.padEnd(26)} frames ${String(st.frames).padStart(4)} mean${fmt(st.mean)} p95${fmt(st.p95)} max${fmt(st.max)} dropped ${String(st.dropped).padStart(3)}  wall${fmt(wall)}ms`);
  }
}
server.close();
if (out) await writeFile(out, JSON.stringify(rows, null, 1));
