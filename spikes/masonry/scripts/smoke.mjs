// Functional smoke test of every interaction, in both engines.
// Usage: node scripts/smoke.mjs [webkit|chromium] (preview server on :4317)
import { chromium, webkit } from 'playwright';

const engines = process.argv[2] ? [process.argv[2]] : ['webkit', 'chromium'];
const base = process.env.URL ?? 'http://localhost:4317/';
let failures = 0;
const check = (cond, msg) => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!cond) failures++;
};

for (const name of engines) {
  for (const variant of ['waapi', 'motion']) {
    const browser = await (name === 'webkit' ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await page.goto(`${base}?morph=${variant}`);
    await page.waitForFunction(() => window.__spike);
    const ready = await page.evaluate(() => window.__spike.ready());
    console.log(`${name} / ${variant}:`, JSON.stringify(ready));
    check(ready.total === 50000, '50k items laid out');
    check(Math.abs(ready.scrollHeight - (ready.height + 32 + 16)) < 4, `scrollHeight ${ready.scrollHeight} matches layout ${ready.height}`);
    let info = await page.evaluate(() => window.__spike.info());
    check(info.domCards < 200 && info.domCards > 10, `windowed: ${info.domCards} cards in DOM`);
    await page.waitForTimeout(400);
    info = await page.evaluate(() => window.__spike.info());
    check(info.domImgs > 10, `${info.domImgs} real <img> elements`);

    // keyboard navigation
    await page.locator('.scroller').focus();
    await page.keyboard.press('ArrowRight');
    const f0 = (await page.evaluate(() => window.__spike.info())).focusIdx;
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowLeft');
    const f1 = (await page.evaluate(() => window.__spike.info())).focusIdx;
    check(f0 >= 0 && f1 >= 0 && f1 !== f0, `arrow keys move focus (${f0} -> ${f1})`);
    check(await page.locator('.focus-ring').count() === 1, 'focus ring drawn');

    // select all
    await page.keyboard.press('Meta+a');
    check((await page.evaluate(() => window.__spike.info())).selected === 50000, 'Cmd-A selects 50k');
    await page.keyboard.press('Escape');

    // click and cmd-click
    const cards = page.locator('.card');
    const b1 = await cards.nth(2).boundingBox();
    const b2 = await cards.nth(5).boundingBox();
    await page.mouse.click(b1.x + 20, b1.y + 20);
    await page.keyboard.down('Meta');
    await page.mouse.click(b2.x + 20, b2.y + 20);
    await page.keyboard.up('Meta');
    check((await page.evaluate(() => window.__spike.info())).selected === 2, 'click + Cmd-click selects 2');

    // lasso with autoscroll at bottom edge
    const before = (await page.evaluate(() => window.__spike.info())).scrollTop;
    await page.mouse.move(300, 200);
    await page.mouse.down();
    await page.mouse.move(700, 600, { steps: 5 });
    const midLasso = (await page.evaluate(() => window.__spike.info())).selected;
    check(midLasso > 3, `lasso selects ${midLasso} by hit-testing the layout`);
    check(await page.locator('.lasso').count() === 1, 'lasso rectangle drawn');
    await page.mouse.move(900, 895, { steps: 3 });
    await page.waitForTimeout(800);
    const after = await page.evaluate(() => window.__spike.info());
    await page.mouse.up();
    check(after.scrollTop > before + 200, `lasso autoscrolls (${before} -> ${after.scrollTop})`);
    check(after.selected > midLasso, `selection grows while autoscrolling (${after.selected})`);

    // column slider relayout keeps the grid valid
    await page.evaluate(() => window.__spike.setCols(8));
    await page.waitForTimeout(100);
    info = await page.evaluate(() => window.__spike.info());
    check(info.cols === 8 && info.domCards > 10, `8 columns: ${info.domCards} cards`);
    await page.evaluate(() => window.__spike.setCols(2));
    info = await page.evaluate(() => window.__spike.info());
    check(info.scrollHeight > 1e7, `2 columns: scrollHeight ${info.scrollHeight} (layout ${info.layoutHeight})`);
    check(Math.abs(info.scrollHeight - info.layoutHeight - 48) < 4, '2 columns: engine honours the full content height');
    // jump to bottom at 2 columns: items still render
    await page.evaluate(() => window.__spike.scrollTo(1e9));
    info = await page.evaluate(() => window.__spike.info());
    check(info.domCards > 0, `bottom of 2-col layout renders ${info.domCards} cards at scrollTop ${info.scrollTop}`);
    await page.evaluate(() => window.__spike.setCols(5));
    await page.evaluate(() => window.__spike.scrollTo(4000));

    // morph open / close / interrupt
    const res = await page.evaluate(() => window.__spike.morph());
    check(res.settled.pinned.length === 0 && res.settled.hiddenId === -1 && res.settled.openId === -1, `morph settles clean ${JSON.stringify(res.settled)}`);
    check(errors.length === 0, `no page errors ${errors.slice(0, 3).join(' | ')}`);
    await browser.close();
  }
}
console.log(failures ? `${failures} failure(s)` : 'all checks passed');
process.exit(failures ? 1 : 0);
