// Frame probe: frame-time percentiles for a scripted fast scroll and for the
// morph, in headless WebKit and Chromium, with the machine load alongside.
//
//   pnpm --filter @squurl/app probe [webkit|chromium ...]   (RUNS=3 by default)
//
// Headless numbers are not WKWebView numbers: rAF is a 60 Hz timer, there is
// no threaded scrolling and no real display link. Use them for relative
// comparisons and the grid's own JS cost; re-measure in the app shell.
import { cpus, loadavg } from "node:os";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "@playwright/test";
import { createServer } from "vite";

const engines = process.argv.slice(2).length ? process.argv.slice(2) : ["webkit", "chromium"];
const RUNS = Number(process.env.RUNS ?? 3);

/** Its own server on a free port: never one already running, which may serve another checkout. */
async function startServer() {
  const server = await createServer({
    configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
    server: { port: 0, strictPort: false },
  });
  await server.listen();
  const url = server.resolvedUrls?.local[0];
  if (!url) throw new Error("demo server has no local URL");
  return { server, base: url };
}

const load = () =>
  loadavg()
    .map((n) => n.toFixed(1))
    .join(" ");
const median = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1];
const summarize = (runs) => ({
  runs: runs.length,
  frames: median(runs.map((r) => r.frames)),
  p50: median(runs.map((r) => r.p50)),
  p95: median(runs.map((r) => r.p95)),
  p99: median(runs.map((r) => r.p99)),
  worst: Math.max(...runs.map((r) => r.worst)),
  dropped: median(runs.map((r) => r.dropped)),
  workP50: median(runs.map((r) => r.work.p50)),
  workP95: median(runs.map((r) => r.work.p95)),
  workWorst: Math.max(...runs.map((r) => r.work.worst)),
  isolated: runs.every((r) => r.isolated),
  ...(runs[0].settled !== undefined ? { settled: runs.every((r) => r.settled) } : {}),
});

const fmt = (name, s) =>
  `${name.padEnd(22)} frame p50 ${s.p50} p95 ${s.p95} p99 ${s.p99} worst ${s.worst} ms | dropped ${s.dropped}/${s.frames} | grid commit p50 ${s.workP50} p95 ${s.workP95} worst ${s.workWorst} ms${s.settled !== undefined ? ` | settled ${s.settled}` : ""}`;

const { server, base } = await startServer();
const report = {
  date: new Date().toISOString(),
  cpu: cpus()[0]?.model,
  cores: cpus().length,
  loadBefore: load(),
  engines: {},
};
console.log(`machine: ${report.cpu} x${report.cores}; load average ${report.loadBefore}`);

try {
  for (const name of engines) {
    const type = name === "webkit" ? webkit : chromium;
    const browser = await type.launch();
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(base);
    await page.waitForFunction(() => window.__grid?.ctl !== undefined);
    await page.evaluate(() => window.__grid.ready());
    await page.waitForTimeout(500);
    const out = { version: browser.version(), load: {}, scenarios: {} };
    console.log(`\n== ${name} ${out.version}  (load ${load()})`);

    for (const [label, pxps] of [
      ["scroll 6000 px/s", 6000],
      ["scroll 2000 px/s", 2000],
    ]) {
      const runs = [];
      for (let i = 0; i < RUNS; i++)
        runs.push(await page.evaluate((v) => window.__grid.scroll(v, 5000), pxps));
      out.scenarios[label] = summarize(runs);
      out.load[label] = load();
      console.log(fmt(label, out.scenarios[label]), `| load ${out.load[label]}`);
    }
    {
      const runs = [];
      for (let i = 0; i < RUNS; i++) {
        await page.evaluate(
          (y) => {
            const el = document.querySelector(".sq-grid");
            if (el) el.scrollTop = y;
          },
          30_000 + i * 3000,
        );
        await page.waitForTimeout(300);
        runs.push(await page.evaluate(() => window.__grid.morphScenario()));
      }
      out.scenarios.morph = summarize(runs);
      out.load.morph = load();
      console.log(fmt("morph", out.scenarios.morph), `| load ${out.load.morph}`);
    }
    {
      const ms = [];
      for (const n of [2, 8, 3, 6, 4, 7, 5]) {
        await page.evaluate((c) => window.__grid.setColumns(c), n);
        await page.waitForTimeout(700);
        ms.push(
          await page.evaluate(() => Math.round((window.__grid.ctl?.lastRelayoutMs ?? 0) * 10) / 10),
        );
      }
      out.scenarios.relayoutCallMs = ms;
      console.log(`${"relayout() call ms".padEnd(22)} ${ms.join(", ")}`);
    }
    out.errors = errors;
    if (errors.length) console.log("page errors:", errors);
    report.engines[name] = out;
    await browser.close();
  }
} finally {
  report.loadAfter = load();
  console.log(`\nload average after: ${report.loadAfter}`);
  if (process.env.JSON) console.log(JSON.stringify(report, null, 2));
  await server.close();
}
