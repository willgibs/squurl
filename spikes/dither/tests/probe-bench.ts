// Per-run frame stats for one engine/tech, to separate first-use cost from steady state.
// node tests/probe-bench.ts webkit css 60
import { chromium, webkit } from "playwright";
import { serve } from "./harness.ts";

const [engine = "webkit", tech = "css", count = "60", extra = ""] = process.argv.slice(2);
const { server, url } = await serve();
const browser = await (engine === "webkit" ? webkit : chromium).launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
page.on("pageerror", (e) => console.error(e.message));
await page.goto(`${url}/demo/bench.html?tech=${tech}&count=${count}${extra}`);
await page.waitForSelector("html[data-ready]");
for (let i = 0; i < 6; i++) {
  const r = await page.evaluate(() => (window as unknown as { __bench: (n: number) => Promise<{ deltas: number[]; work: number[] }> }).__bench(1));
  const d = r.deltas;
  console.log(`run ${i}: frames ${d.length} max ${Math.max(...d).toFixed(0)} >25ms ${d.filter((x) => x > 25).length} wall ${r.work[0]?.toFixed(0)} deltas ${d.map((x) => x.toFixed(0)).join(",")}`);
}
await browser.close();
server.close();
