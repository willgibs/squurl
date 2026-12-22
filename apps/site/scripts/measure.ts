// Measures the built home page in Chromium: Largest Contentful Paint, Cumulative Layout Shift
// (through the swap from still to live demo) and gzipped script sizes, unthrottled and with 4x CPU
// throttling on a fast-4G network profile. Prints the load average beside every number, since the
// machine is shared. Budget (docs/performance.md): LCP 1.5 s or less.
//
//   node scripts/measure.ts [dist] [--runs 3]
import { readdirSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { loadavg } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { chromium } from "@playwright/test";
import { startServer } from "./serve.ts";

const dir = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "dist";
const at = process.argv.indexOf("--runs");
const RUNS = at > 0 ? Number(process.argv[at + 1]) : 3;
const LCP_BUDGET_MS = 1500;
const SHELL_BUDGET = 5 * 1024;

/** Chrome DevTools' "Fast 4G" figures: 9 Mbit/s down, 1.5 Mbit/s up, 150 ms round trip. */
const FAST_4G = { latency: 150, download: (9_000_000 / 8) | 0, upload: (1_500_000 / 8) | 0 };

const load = () =>
  loadavg()
    .map((n) => n.toFixed(0))
    .join(" ");
const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;

function sizes() {
  const assets = join(dir, "assets");
  const out = { shellJs: 0, homeJs: 0, homeCss: 0, demoJs: 0, demoCss: 0, files: [] as string[] };
  // What the home page itself links: its sheets, and its scripts beside the shell.
  const home = readFileSync(join(dir, "index.html"), "utf8");
  for (const name of readdirSync(assets)) {
    const gz = gzipSync(readFileSync(join(assets, name)), { level: 9 }).length;
    const onHome = home.includes(`/assets/${name}"`);
    if (name.endsWith(".js")) {
      if (name.startsWith("shell-")) out.shellJs += gz;
      else if (onHome) out.homeJs += gz;
      else out.demoJs += gz;
    } else if (name.endsWith(".css")) {
      if (onHome) out.homeCss += gz;
      else if (name.startsWith("demo-")) out.demoCss += gz;
    }
    out.files.push(`${name} ${kb(gz)}`);
  }
  return out;
}

interface Run {
  lcp: number;
  lcpElement: string;
  cls: number;
  live: number;
}

async function measure(base: string, throttled: boolean): Promise<Run> {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.addInitScript(() => {
    const w = window as unknown as { __lcp: { t: number; el: string }; __cls: number };
    w.__lcp = { t: 0, el: "" };
    w.__cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        const el = (e as unknown as { element?: Element }).element;
        w.__lcp = {
          t: e.startTime,
          el: el ? el.tagName.toLowerCase() + (el.id ? `#${el.id}` : "") : "",
        };
      }
    }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        const s = e as unknown as { value: number; hadRecentInput: boolean };
        if (!s.hadRecentInput) w.__cls += s.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  if (throttled) {
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: FAST_4G.latency,
      downloadThroughput: FAST_4G.download,
      uploadThroughput: FAST_4G.upload,
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  }
  await page.goto(base, { waitUntil: "load" });
  await page.waitForSelector("#live[data-live]", { timeout: 120_000 });
  const live = await page.evaluate(() => performance.now());
  await page.waitForTimeout(1000);
  const result = await page.evaluate(() => {
    const w = window as unknown as { __lcp: { t: number; el: string }; __cls: number };
    return { lcp: w.__lcp.t, lcpElement: w.__lcp.el, cls: w.__cls };
  });
  await browser.close();
  return { ...result, live };
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

const s = sizes();
console.log(`load average ${load()}`);
console.log(
  `gzipped: shell script ${kb(s.shellJs)} (budget ${kb(SHELL_BUDGET)}), home's own ${kb(s.homeJs)}, ` +
    `home CSS ${kb(s.homeCss)}; ` +
    `demo scripts ${kb(s.demoJs)}, demo CSS ${kb(s.demoCss)} (loaded only by the demo frame)`,
);
for (const f of s.files) console.log(`  ${f}`);

const server = await startServer(dir, 0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
const failed = s.shellJs > SHELL_BUDGET;
for (const throttled of [false, true]) {
  const runs: Run[] = [];
  for (let i = 0; i < RUNS; i++) runs.push(await measure(base, throttled));
  const lcp = median(runs.map((r) => r.lcp));
  const label = throttled ? "4x CPU, fast 4G" : "unthrottled    ";
  console.log(
    `${label}  LCP median ${lcp.toFixed(0)} ms (best ${Math.min(...runs.map((r) => r.lcp)).toFixed(0)}, ` +
      `element ${runs[0]?.lcpElement})  CLS max ${Math.max(...runs.map((r) => r.cls)).toFixed(4)}  ` +
      `demo live at ${median(runs.map((r) => r.live)).toFixed(0)} ms  load average ${load()}`,
  );
  // Reported, not gated: one run on a shared, loaded machine can be descheduled past any limit.
  if (lcp > LCP_BUDGET_MS) console.log(`  LCP over the ${LCP_BUDGET_MS} ms budget at this load`);
}
server.close();
console.log(failed ? "shell script OVER BUDGET" : "shell script within budget");
process.exitCode = failed ? 1 : 0;
