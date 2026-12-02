import { z } from "zod";
import { named } from "./registry.ts";

export const AppInfoParams = named("AppInfoParams", z.object({}));

export const TransientPlace = named(
  "TransientPlace",
  z.enum(["translocated", "temporary", "disk_image"]),
  {
    description:
      "Why the app runs from a place that will vanish: translocated by Gatekeeper, inside a temporary folder, or on a read-only disk image.",
  },
);

export const AppInfoResult = named(
  "AppInfoResult",
  z.object({
    /** The app's version, such as "1.2.0". */
    version: z.string().min(1).max(32),
    /** The running app bundle's build number (`CFBundleVersion`). Absent outside an app bundle. */
    build: z.string().min(1).max(32).optional(),
    /** Absent while the app stays where it is. */
    transientPlace: TransientPlace.optional(),
  }),
);
