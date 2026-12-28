// Importing every module registers every named type in `api`.
export * from "./app.ts";
export * from "./boards.ts";
export * from "./clients.ts";
export * from "./collection-file.ts";
export * from "./collections.ts";
export * from "./commands.ts";
export * from "./descriptions.ts";
export * from "./details.ts";
export * from "./envelope.ts";
export * from "./events.ts";
export * from "./extension.ts";
export * from "./history.ts";
export * from "./inbox.ts";
export * from "./items.ts";
export * from "./library.ts";
export * from "./moves.ts";
export * from "./place.ts";
export * from "./primitives.ts";
export * from "./registry.ts";
export * from "./runs.ts";
export * from "./search-days.ts";
export * from "./search-words.ts";
export * from "./searches.ts";
export * from "./sync.ts";
export * from "./tags.ts";
export * from "./view.ts";

/** Contract version. Bumped on every contract change; lane briefs name the version they build on. */
export const API_VERSION = "1.1.0" as const;
