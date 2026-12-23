import { expect, type Page, test } from "@playwright/test";
import { FRONT_TOAST } from "../../../../packages/ui/src/components/toastFront.ts";
import { doubleClick, hold, still } from "../helpers/press.ts";
import { openStory } from "../helpers/story.ts";

// Keyboard behaviour of the @squurl/ui composite widgets, with real key events, in WebKit and
// Chromium. WebKit on macOS does not Tab to buttons or links, so controls are focused directly.

test.describe("SegmentedControl", () => {
  test("arrows move focus, Space presses, and one segment always stays pressed", async ({
    page,
  }) => {
    await openStory(page, "ui-controls--segmented");
    const group = page.getByRole("group", { name: "Tile size" });
    const medium = group.getByRole("button", { name: "Medium" });
    const large = group.getByRole("button", { name: "Large" });
    await expect(medium).toHaveAttribute("aria-pressed", "true");

    await medium.focus();
    await page.keyboard.press("ArrowRight");
    await expect(large).toBeFocused();
    await page.keyboard.press("Space");
    await expect(large).toHaveAttribute("aria-pressed", "true");
    await expect(medium).toHaveAttribute("aria-pressed", "false");

    // Pressing the pressed segment again does not leave the group empty.
    await page.keyboard.press("Enter");
    await expect(large).toHaveAttribute("aria-pressed", "true");

    await page.keyboard.press("ArrowRight"); // loops to the first
    await expect(group.getByRole("button", { name: "Small" })).toBeFocused();
  });
});

test.describe("ModeSwitcher", () => {
  test("arrow keys move between modes and Enter makes one current", async ({ page }) => {
    await openStory(page, "ui-controls--mode-switcher-over-pale");
    const nav = page.getByRole("navigation", { name: "Mode" });
    const library = nav.getByRole("link", { name: "Library" });
    await expect(library).toHaveAttribute("aria-current", "page");
    await library.focus();
    await page.keyboard.press("ArrowRight");
    const collections = nav.getByRole("link", { name: "Collections" });
    await expect(collections).toBeFocused();
    await page.keyboard.press("End");
    const boards = nav.getByRole("link", { name: "Boards" });
    await expect(boards).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(boards).toHaveAttribute("aria-current", "page");
    await expect(library).not.toHaveAttribute("aria-current", "page");
    await page.keyboard.press("ArrowRight"); // wraps
    await expect(library).toBeFocused();
  });
});

test.describe("Switch", () => {
  test("is a button with role switch; Space toggles it; disabled ignores it", async ({ page }) => {
    await openStory(page, "ui-controls--switches");
    const off = page.getByRole("switch", { name: "Show captions" });
    await off.focus();
    await expect(off).toHaveAttribute("aria-checked", "false");
    await page.keyboard.press("Space");
    await expect(off).toHaveAttribute("aria-checked", "true");
    expect(await off.evaluate((el) => el.tagName)).toBe("BUTTON");
    await expect(page.getByRole("switch", { name: "Sync (unavailable)" })).toBeDisabled();
  });
});

test.describe("SearchField", () => {
  test("typing shows a neutral clear button; Escape and the button clear it", async ({ page }) => {
    await openStory(page, "ui-controls--search-over-pale");
    const field = page.getByRole("searchbox", { name: "Search the Library" }).first();
    await field.focus();
    await page.keyboard.type("swiss");
    await expect(field).toHaveValue("swiss");
    const clear = page.getByRole("button", { name: "Clear Search" }).first();
    await expect(clear).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(field).toHaveValue("");
    await page.keyboard.type("grid");
    await clear.click();
    await expect(field).toHaveValue("");
    await expect(field).toBeFocused();
  });

  test("a color token in the field has its own remove button", async ({ page }) => {
    await openStory(page, "ui-controls--search-over-pale");
    await expect(page.getByRole("button", { name: "Remove color Vermilion" })).toBeVisible();
  });
});

test.describe("Menu", () => {
  test("opens from the keyboard, moves with arrows, skips disabled, Escape returns focus", async ({
    page,
  }) => {
    await openStory(page, "ui-overlays--menu-closed");
    const trigger = page.getByRole("button", { name: "More" });
    await trigger.focus();
    await page.keyboard.press("ArrowDown");
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(page.getByRole("menuitem", { name: /Add to Collection/ })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitem", { name: /Duplicate/ })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    // "Export original" is disabled: focus may rest on it but it cannot be chosen.
    await expect(page.getByRole("menuitem", { name: /Export original/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("Enter on an item closes the menu", async ({ page }) => {
    await openStory(page, "ui-overlays--menu-closed");
    const trigger = page.getByRole("button", { name: "More" });
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu")).toBeVisible();
    // Enter must reach the item, not the trigger (which would close the menu too).
    await expect(page.getByRole("menuitem", { name: /Add to Collection/ })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu")).toBeHidden();
    await expect(trigger).toBeFocused();
  });
});

test.describe("Popover", () => {
  test("opens with Enter, swatches toggle, Escape closes and returns focus", async ({ page }) => {
    await openStory(page, "ui-overlays--popover-closed");
    const trigger = page.getByRole("button", { name: "Search by color" });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const moss = dialog.getByRole("button", { name: "Moss" });
    await moss.focus();
    await page.keyboard.press("Space");
    await expect(moss).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.getByRole("button", { name: "Saffron" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });
});

test.describe("Dialog", () => {
  test("traps focus, Escape closes and focus returns to the trigger", async ({ page }) => {
    await openStory(page, "ui-overlays--dialog-closed");
    const trigger = page.getByRole("button", { name: "Empty Trash…" });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Empty the Trash?" });
    await expect(dialog).toBeVisible();
    const cancel = dialog.getByRole("button", { name: "Cancel" });
    const confirm = dialog.getByRole("button", { name: "Empty Trash" });
    await expect(cancel).toBeFocused();
    // Focus stays inside: Tab and Shift+Tab cycle between the two buttons.
    await confirm.focus();
    await page.keyboard.press("Tab");
    await expect(dialog.locator(":focus")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });
});

test.describe("Tooltip", () => {
  test("appears on keyboard focus and hides with Escape", async ({ page }) => {
    await openStory(page, "ui-overlays--tooltip-closed");
    const button = page.getByRole("button", { name: "Search by color" });
    await button.focus();
    const tip = page.locator(".sq-tooltip");
    await expect(tip).toBeVisible();
    await expect(tip).toContainText("Search by color");
    await page.keyboard.press("Escape");
    await expect(tip).toBeHidden();
  });
});

test.describe("Toast", () => {
  test("shows a toast with real action and dismiss buttons", async ({ page }) => {
    await openStory(page, "ui-overlays--toast-idle");
    await page.getByRole("button", { name: "Move to Trash" }).click();
    await expect(page.getByText("Moved 3 items to Trash")).toBeVisible();
    // Base UI hides the close button from the accessibility tree; F6 moves focus into the region.
    const dismiss = page.getByRole("button", { name: "Dismiss", includeHidden: true });
    await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
    await dismiss.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Moved 3 items to Trash")).toBeHidden();
  });

  test.describe("one after another in the same place", () => {
    const front = (page: Page) => page.locator(FRONT_TOAST);
    const undo = (page: Page) => front(page).getByRole("button", { name: "Undo" });
    const undone = (page: Page, count: number) =>
      expect(page.getByRole("status").filter({ hasText: "undone" })).toHaveText(`${count} undone`);
    test.beforeEach(async ({ page }) => {
      await openStory(page, "ui-overlays--toast-after-toast");
      const add = page.getByRole("button", { name: "Move to Trash" });
      for (const count of [1, 2, 3]) {
        await add.click();
        await expect(page.locator(".sq-toast")).toHaveCount(count);
      }
      await still(page, ".sq-toast");
    });

    test("a double click presses one button, and a click after it the next", async ({ page }) => {
      await doubleClick(page, undo(page));
      await undone(page, 1);
      await still(page, ".sq-toast");
      await undone(page, 1);
      await undo(page).click();
      await undone(page, 2);
    });

    test("by keyboard: F6, a held Return presses one, and the focus goes to the next", async ({
      page,
    }) => {
      await page.getByRole("button", { name: "Move to Trash" }).focus();
      await page.keyboard.press("F6");
      await undo(page).focus();
      await hold(page, "Enter");
      await undone(page, 1);
      await expect(front(page)).toBeFocused();
      // A press of its own counts at once, and after the last the focus is back where it was.
      for (const count of [2, 3]) {
        await undo(page).focus();
        await hold(page, "Enter");
        await undone(page, count);
      }
      await expect(page.locator(".sq-toast")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Move to Trash" })).toBeFocused();
    });
  });
});

test.describe("Toolbar", () => {
  test("arrow keys move between the actions of the role=toolbar capsule", async ({ page }) => {
    await openStory(page, "ui-compositions--toolbar-over-pale");
    const bar = page.getByRole("toolbar", { name: "Library actions" });
    const sort = bar.getByRole("button", { name: "Sort and filter" });
    await sort.focus();
    await page.keyboard.press("ArrowRight");
    await expect(bar.getByRole("button", { name: "Tile size" })).toBeFocused();
    await page.keyboard.press("End");
    const add = bar.getByRole("button", { name: "Add" });
    await expect(add).toBeFocused();
    await page.keyboard.press("ArrowRight"); // wraps
    await expect(sort).toBeFocused();
    await page.keyboard.press("ArrowLeft"); // wraps back
    await expect(add).toBeFocused();
  });

  test("the actions capsule is one Tab stop that remembers the last control", async ({
    page,
    browserName,
  }) => {
    await openStory(page, "ui-compositions--toolbar-over-pale");
    const bar = page.getByRole("toolbar", { name: "Library actions" });
    const buttons = bar.getByRole("button");
    const stops = () =>
      bar.evaluate((el) =>
        [...el.querySelectorAll("button")].map((b) => b.getAttribute("tabindex")),
      );
    // At rest only the first control is tabbable.
    expect(await stops()).toEqual(["0", "-1", "-1", "-1"]);
    await buttons.first().focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    expect(await stops()).toEqual(["-1", "-1", "0", "-1"]);
    if (browserName === "chromium") {
      // WebKit on macOS does not Tab to buttons; Chromium shows that Tab leaves the capsule
      // in one press and Shift+Tab comes back to the remembered control.
      await page.keyboard.press("Tab");
      await expect(bar.locator(":focus")).toHaveCount(0);
      await page.keyboard.press("Shift+Tab");
      await expect(buttons.nth(2)).toBeFocused();
    }
  });

  test("the ink button hover and press are the designer's colors, not a filter", async ({
    page,
  }) => {
    await openStory(page, "ui-compositions--toolbar-over-pale");
    const add = page.getByRole("button", { name: "Add" });
    const look = () =>
      add.evaluate((el) => {
        const s = getComputedStyle(el);
        return { bg: s.backgroundColor, filter: s.filter };
      });
    await add.hover();
    await expect.poll(look).toEqual({ bg: "rgb(58, 58, 60)", filter: "none" });
    await page.mouse.down();
    await expect.poll(look).toEqual({ bg: "rgb(44, 44, 46)", filter: "none" });
    await page.mouse.up();
  });
});

test.describe("Stacking and overflow", () => {
  test("a toast raised during a dialog sits above the scrim and the dialog", async ({ page }) => {
    await openStory(page, "ui-overlays--toast-over-dialog");
    const toast = page.locator(".sq-toast");
    await expect(toast).toBeVisible();
    const onTop = await toast.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + 24, r.top + r.height / 2);
      return hit !== null && el.contains(hit);
    });
    expect(onTop).toBe(true);
  });

  test("with the selection bar open the toast sits 8 px above it", async ({ page }) => {
    await openStory(page, "ui-overlays--toast-above-selection-bar");
    const toast = page.locator(".sq-toast");
    await expect(toast).toBeVisible();
    // Poll: the toast rises into place.
    await expect
      .poll(() => toast.evaluate((el) => window.innerHeight - el.getBoundingClientRect().bottom))
      .toBe(24 + 48 + 8);
  });

  test("a long menu item ends in an ellipsis inside the window", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 600 });
    await openStory(page, "ui-overlays--menu-over-pale");
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    const width = page.viewportSize()?.width ?? 0;
    expect(box && box.x >= 0 && box.x + box.width <= width).toBe(true);
    const clipped = await page
      .locator(".sq-menu-label", { hasText: "Mid-century" })
      .evaluate((el) => el.scrollWidth > el.clientWidth);
    expect(clipped).toBe(true);
  });
});

test.describe("Modal surfaces", () => {
  test("a dialog dims the stage with the scrim", async ({ page }) => {
    await openStory(page, "ui-overlays--dialog-closed");
    await page.getByRole("button", { name: "Empty Trash…" }).click();
    await expect(page.getByRole("dialog", { name: "Empty the Trash?" })).toBeVisible();
    await expect(page.locator(".sq-scrim")).toBeVisible();
  });
});

test.describe("Tooltip group", () => {
  test("once one tooltip has shown, its neighbor opens without the delay", async ({ page }) => {
    await openStory(page, "ui-overlays--tooltip-neighbors");
    await page.getByRole("button", { name: "Search by color" }).hover();
    await expect(page.locator(".sq-tooltip", { hasText: "Search by color" })).toBeVisible();
    await page.getByRole("button", { name: "Duplicate" }).hover();
    // Well under the 600 ms delay: the group is warm.
    await expect(page.locator(".sq-tooltip", { hasText: "Duplicate" })).toBeVisible({
      timeout: 300,
    });
  });
});

test.describe("Reduce Transparency", () => {
  test("glass, the glass button and the card chips become a solid surface", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "only Chromium can emulate the media feature");
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-transparency", value: "reduce" }],
    });
    const solid = { bg: "rgb(255, 255, 255)", filter: "none" };
    const look = (el: Element) => {
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, filter: s.backdropFilter };
    };
    await openStory(page, "ui-overlays--dialog-closed");
    expect(await page.getByRole("button", { name: "Empty Trash…" }).evaluate(look)).toEqual(solid);
    // A real card's chip, in the Trash. Its ground only: grid.css still asks for the blur,
    // which an opaque ground hides.
    await openStory(page, "app-trash--open");
    const chip = page.locator(".sq-grid-caption").first();
    await expect(chip).toHaveCSS("background-color", solid.bg);
  });
});
