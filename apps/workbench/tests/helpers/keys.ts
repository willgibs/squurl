/**
 * The key that moves focus to the next control. Playwright's WebKit, as Safari by default, Tabs
 * only to fields; Option-Tab reaches buttons and links too. Chromium Tabs to everything.
 */
export function tabKey(browserName: string): "Alt+Tab" | "Tab" {
  return browserName === "webkit" ? "Alt+Tab" : "Tab";
}
