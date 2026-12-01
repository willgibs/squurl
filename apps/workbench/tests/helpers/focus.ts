import { expect, type Locator, type Page } from "@playwright/test";

const TABBABLE =
  "button, [href], input, select, textarea, [tabindex]:not([tabindex='-1']), [contenteditable='true']";

/**
 * Where focus is: "inside" the dialog, or a short description of the element outside it. Checked
 * at once, with no frame waited for: a focus trap that hands focus back a frame later lets a
 * second key (a held Tab, a busy machine) go on to the page's body and the app behind.
 */
function whereFocusIs(dialog: Locator): Promise<string> {
  return dialog.evaluate((el) => {
    const a = document.activeElement;
    if (a && el.contains(a)) return "inside";
    return a ? `${a.tagName.toLowerCase()} ${a.outerHTML.slice(0, 100)}` : "none";
  });
}

/**
 * "Tab stays inside": with a dialog open, Shift-Tab and Tab once from where focus starts, then Tab as many times as the dialog has controls plus two,
 * then Shift-Tab the same number; after every press focus is inside `dialog` (the topmost one),
 * at once, never on the page's body or anything behind it.
 */
export async function tabStaysInside(page: Page, dialog: Locator): Promise<void> {
  await expect(dialog).toBeVisible();
  expect(await whereFocusIs(dialog)).toBe("inside");
  const controls = await dialog.evaluate(
    (el, sel) =>
      [...el.querySelectorAll<HTMLElement>(sel)].filter(
        (c) => !(c as HTMLButtonElement).disabled && c.checkVisibility() && !c.closest("[inert]"),
      ).length,
    TABBABLE,
  );
  // Shift-Tab first, from where the dialog put focus (the focused view starts on itself), then
  // back to the start.
  for (const key of ["Shift+Tab", "Tab"]) {
    await page.keyboard.press(key);
    expect(await whereFocusIs(dialog), `${key} from where focus started`).toBe("inside");
  }
  for (const key of ["Tab", "Shift+Tab"]) {
    for (let i = 0; i < controls + 2; i++) {
      await page.keyboard.press(key);
      expect(await whereFocusIs(dialog), `${key} number ${i + 1}`).toBe("inside");
    }
  }
}
