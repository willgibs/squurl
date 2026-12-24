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

/** How long nothing may happen before the page counts as at rest, ms and frames: a slow Mac draws
 * few, and what a person waits for there comes late as well. */
const QUIET = { ms: 600, frames: 30 } as const;
/** A page that never comes to rest is a fault of its own. */
const LONGEST = 15_000;

/**
 * Where the focus is once everything has come to rest: nothing in the page changes, no animation
 * runs, and the focus stays where it is. What a person sees there, as `button "Leave"`, or why they
 * see nothing, which begins with "lost": on no control at all, or on one that is hidden, inert,
 * scrolled away or under something else.
 *
 * Asked at once, the answer can be a control that is on its way out and takes the focus with it.
 */
export function focusAtRest(page: Page): Promise<string> {
  return page.evaluate(
    async ({ quiet, longest }) => {
      const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
      let changes = 0;
      const watch = new MutationObserver(() => {
        changes++;
      });
      watch.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
      const runs = () =>
        document
          .getAnimations()
          .filter(
            (a) =>
              a.playState === "running" &&
              Number.isFinite(Number(a.effect?.getComputedTiming().endTime ?? 0)),
          ).length;
      const began = performance.now();
      let since = began;
      let frames = 0;
      let was = "";
      let held: Element | null = null;
      while (performance.now() - since < quiet.ms || frames < quiet.frames) {
        await frame();
        const now = `${changes}`;
        if (now !== was || runs() > 0 || held !== document.activeElement) {
          since = performance.now();
          frames = 0;
        } else frames++;
        was = now;
        held = document.activeElement;
        if (performance.now() - began > longest) return "the page never came to rest";
      }
      watch.disconnect();

      const a = document.activeElement;
      if (!a || a === document.body || a === document.documentElement) return "lost: on nothing";
      const labelled = a.getAttribute("aria-labelledby");
      const name =
        a.getAttribute("aria-label") ??
        (labelled
          ? labelled
              .split(" ")
              .map((id) => document.getElementById(id)?.textContent ?? "")
              .join(" ")
          : a.textContent?.trim().slice(0, 60)) ??
        "";
      const role =
        a.getAttribute("role") ??
        ({ A: "link", BUTTON: "button", INPUT: "field", TEXTAREA: "field" }[a.tagName] ||
          a.tagName.toLowerCase());
      const what = `${role} "${name}"`;
      if (a.closest("[inert]")) return `lost: ${what} is inert`;
      if (!a.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
        return `lost: ${what} is hidden`;
      // Cut by whatever scrolls or clips it, as a person sees it.
      const seen = await new Promise<number>((r) => {
        const io = new IntersectionObserver(([e]) => {
          io.disconnect();
          r(e?.isIntersecting ? e.intersectionRect.width * e.intersectionRect.height : 0);
        });
        io.observe(a);
      });
      if (seen === 0) return `lost: ${what} is out of sight`;
      const over = [...document.querySelectorAll("[role='dialog'], [role='alertdialog']")].filter(
        (d) =>
          !d.contains(a) &&
          !a.contains(d) &&
          d.getAttribute("aria-modal") === "true" &&
          !d.closest("[inert]") &&
          d.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
          // Another dialog over it, not one it stands over.
          !(d.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING),
      );
      if (over.length > 0) return `lost: ${what} is under ${over[0]?.getAttribute("aria-label")}`;
      return what;
    },
    { quiet: QUIET, longest: LONGEST },
  );
}
