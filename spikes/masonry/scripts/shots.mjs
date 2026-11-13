// Screenshots for docs/spikes/assets (JPEG, scaled, each kept under 200 KB).
// Usage: node scripts/shots.mjs [outDir] (preview server on :4317)
import { webkit } from 'playwright';
import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

const out = process.argv[2] ?? 'results/shots';
await mkdir(out, { recursive: true });
const base = 'http://localhost:4317/';
const browser = await webkit.launch();

async function open(variant = 'waapi') {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await page.goto(`${base}?morph=${variant}`);
  await page.waitForFunction(() => window.__spike);
  await page.evaluate(() => window.__spike.ready());
  await page.evaluate(() => window.__spike.scrollTo(2400));
  await page.waitForTimeout(800);
  return page;
}
const shot = async (page, name) => {
  const path = join(out, name);
  await page.screenshot({ path, type: 'jpeg', quality: 62 });
  console.log(name, Math.round((await stat(path)).size / 1024), 'KB');
};

{
  const page = await open();
  await shot(page, 'masonry-grid.jpg');
  // lasso + focus ring
  await page.locator('.scroller').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await page.mouse.move(240, 180);
  await page.mouse.down();
  await page.mouse.move(820, 560, { steps: 6 });
  await page.waitForTimeout(200);
  await shot(page, 'masonry-lasso.jpg');
  await page.mouse.up();
  await page.keyboard.press('Escape');
  // relayout mid-animation
  await page.evaluate(() => window.__spike.setCols(5));
  await page.evaluate(() => {
    const input = document.querySelector('input[type=range]');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    set.call(input, '3');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForTimeout(90);
  await shot(page, 'masonry-relayout-mid.jpg');
  await page.waitForTimeout(800);
  // morph mid-flight and settled
  const id = await page.evaluate(() => Number(document.querySelectorAll('.card')[8].dataset.id));
  await page.evaluate((id) => window.__morphOpen?.(id), id);
  await page.locator(`.card[data-id="${id}"]`).dblclick();
  await page.waitForTimeout(110);
  await shot(page, 'masonry-morph-mid.jpg');
  await page.waitForTimeout(800);
  await shot(page, 'masonry-focused.jpg');
  await page.close();
}
{
  // Motion variant: the returning image is clipped by the scroller
  const page = await open('motion');
  const id = await page.evaluate(() => Number(document.querySelectorAll('.card')[3].dataset.id));
  await page.locator(`.card[data-id="${id}"]`).dblclick();
  await page.waitForTimeout(900);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(70);
  await shot(page, 'masonry-motion-close-mid.jpg');
  await page.close();
}
await browser.close();
