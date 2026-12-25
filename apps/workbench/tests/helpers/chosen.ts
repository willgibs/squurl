import type { Page } from "@playwright/test";

/** What is chosen as text, from which place to which; null for nothing. */
export function chosenText(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const s = getSelection();
    if (!s || s.isCollapsed) return null;
    const at = (n: Node | null) =>
      n instanceof Element ? n.className || n.localName : n?.nodeValue;
    return `${at(s.anchorNode)} to ${at(s.focusNode)}: ${s}`;
  });
}

/** Presses at a place with the browser's own mouse and pulls it out of the window, and about there. */
export async function pullOut(page: Page, x: number, y: number): Promise<void> {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(-60, y, { steps: 10 });
  await page.mouse.move(-60, 40, { steps: 5 });
}
