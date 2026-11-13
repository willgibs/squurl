// Breaks down the synchronous cost of animated relayouts (column changes).
// Usage: node scripts/probe-relayout.mjs [webkit|chromium]
import { chromium, webkit } from 'playwright';

for (const name of process.argv[2] ? [process.argv[2]] : ['webkit', 'chromium']) {
  const browser = await (name === 'webkit' ? webkit : chromium).launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage();
  await page.goto('http://localhost:4317/');
  await page.waitForFunction(() => window.__spike);
  await page.evaluate(() => window.__spike.ready());
  await page.evaluate(() => window.__spike.scrollTo(20000));
  for (let run = 0; run < 2; run++) {
    const r = await page.evaluate(() => window.__spike.relayout());
    console.log(`${name} run ${run}: total ms`, r.relayoutCallMs.join(', '));
    for (const b of r.breakdown) console.log('   ', JSON.stringify(b));
  }
  await browser.close();
}
