import { z } from "zod";
import { Timestamp } from "./primitives.ts";
import { named } from "./registry.ts";

export const BrowserId = named(
  "BrowserId",
  z.enum(["chrome", "chrome-beta", "chrome-canary", "chromium", "edge", "brave", "arc"]),
  {
    description:
      "A browser the extension runs in: Google Chrome, Google Chrome Beta, Google Chrome Canary, Chromium, Microsoft Edge, Brave or Arc, in that order.",
  },
);

/** One browser on this Mac, as Settings shows it. */
export const ExtensionBrowser = named(
  "ExtensionBrowser",
  z.object({
    id: BrowserId,
    /** The browser's own name, such as "Google Chrome". */
    name: z.string().min(1).max(64),
    /** On: the browser can start Squurl's native host (its manifest is in the browser's folder). */
    enabled: z.boolean(),
    /** The last time the extension connected from this browser. Absent when it never has. */
    extensionSeenAt: Timestamp.optional(),
    /** The last save that arrived from this browser, live or from the Inbox. Absent when none has. */
    lastSaveAt: Timestamp.optional(),
  }),
);

export const ExtensionBlocked = named("ExtensionBlocked", z.enum(["transient_place"]), {
  description:
    "Why no browser can be turned on or off: transient_place, the app runs from a place that will vanish.",
});

export const ExtensionBrowsersParams = named("ExtensionBrowsersParams", z.object({}));

export const ExtensionBrowsersResult = named(
  "ExtensionBrowsersResult",
  z.object({
    /**
     * Every browser whose data folder is on this Mac, and any other the extension is still on in,
     * which can be turned off; in BrowserId's order.
     */
    browsers: z.array(ExtensionBrowser).max(7),
    /**
     * Absent while a browser can be turned on or off. `transient_place`: the app runs from a place
     * that will vanish (app.info's `transientPlace`), so no manifest is written or removed.
     */
    blocked: ExtensionBlocked.optional(),
  }),
);

export const ExtensionSetBrowserParams = named(
  "ExtensionSetBrowserParams",
  z.object({ id: BrowserId, enabled: z.boolean() }),
);

export const ExtensionSetBrowserResult = named(
  "ExtensionSetBrowserResult",
  z.object({ browser: ExtensionBrowser }),
);
