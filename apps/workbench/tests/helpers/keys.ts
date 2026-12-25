import type { Page } from "@playwright/test";

/**
 * The key that moves focus to the next control. Playwright's WebKit, as Safari by default, Tabs
 * only to fields and to what has a `tabindex`; Option-Tab reaches buttons and links too. Chromium
 * Tabs to everything, and so does the Mac app, which asks WebKit for it: `KeyboardReachTests.swift`
 * and `just smoke` hold that, as no test in a browser can.
 */
export function tabKey(browserName: string): "Alt+Tab" | "Tab" {
  return browserName === "webkit" ? "Alt+Tab" : "Tab";
}

/**
 * Whether the page lets Control, Command and `key` together pass, so that the Mac's menu bar gets
 * them. Sent as an event where focus is: a real press could reach the browser's own menu bar.
 */
export function leftForTheMac(page: Page, key: string): Promise<boolean> {
  return page.evaluate(
    (k) =>
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent("keydown", {
          key: k,
          code: `Key${k.toUpperCase()}`,
          ctrlKey: true,
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    key,
  );
}
