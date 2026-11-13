// Do engines cross-fade between mask images in keyframes? (Why the kit uses steps(1, end).)
import { chromium, webkit } from "playwright";
import { thresholdTile } from "../src/index.ts";
import { decodePng, palette } from "./harness.ts";

const a = thresholdTile(4, 4).url;
const b = thresholdTile(4, 12).url;
for (const [n, t] of [["webkit", webkit], ["chromium", chromium]] as const) {
  const browser = await t.launch();
  const page = await browser.newPage({ viewport: { width: 200, height: 100 } });
  const res: string[] = [];
  for (const timing of ["linear", "steps(1,end)"]) {
    await page.setContent(`<style>body{margin:0;background:#fff}
      @keyframes k{from{mask-image:url("${a}")}to{mask-image:url("${b}")}}
      .x{width:96px;height:96px;background:#000;mask-size:8px 8px;animation:k 1s ${timing} -500ms paused both}</style><div class=x></div>`);
    await page.waitForTimeout(100);
    const img = decodePng(await page.screenshot({ clip: { x: 0, y: 0, width: 96, height: 96 } }));
    res.push(`${timing}: ${palette(img).length} colours`);
  }
  console.log(n.padEnd(8), res.join(" | "));
  await browser.close();
}
