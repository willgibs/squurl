// Runs of screenshots: the screenshots of one app that were taken one soon after another (README,
// "Runs of screenshots"). Worked out from the items as it is asked for, never stored.
import { z } from "zod";
import { ItemFilter, LayoutRow } from "./items.ts";
import { named } from "./registry.ts";

export { RUN_GAP_SECONDS, RUN_ITEMS_MAX, SCREENSHOT_NAMES } from "./limits.ts";

export const ItemRun = named(
  "ItemRun",
  z.object({
    /** Its screenshots, in the order they were taken. */
    rows: z.array(LayoutRow).min(2),
    /** The app they all show, as their sourceTitle names it. Absent where no name is known. */
    app: z.string().min(1).max(500).optional(),
  }),
  {
    description:
      "Screenshots of one app, each taken at most RUN_GAP_SECONDS after the one before it. Those whose app is not known are runs among themselves.",
  },
);

export const ItemsRunsParams = named(
  "ItemsRunsParams",
  z.object({
    /** Which items to look among, as items.query takes it; the library when left out. */
    filter: ItemFilter.optional(),
  }),
);

export const ItemsRunsResult = named(
  "ItemsRunsResult",
  z.object({
    /**
     * The run with the newest screenshot first. No item is in two. With more than RUN_ITEMS_MAX
     * items in them, the runs before those are left out.
     */
    runs: z.array(ItemRun),
  }),
);
