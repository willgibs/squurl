// The site's few owner decisions, in one place. Read at build time only.

/**
 * Whether the pages follow the system appearance ("system") or are always light ("light").
 * The owner approved the light page; the dark one is an option (docs/design/handoff/site.md).
 * Switching is this one line: the build then omits `data-scheme`, declares both colour schemes and
 * offers the dark still. The tests cover both values.
 */
export const APPEARANCE: Appearance = "light";

export type Appearance = "light" | "system";

/** STAND-IN: the footer credit, the repository owner's name as in the git history, to confirm. */
export const MAKER = "Will Gibson";

/** The attributes the root element and the color-scheme meta get for an appearance. */
export function appearanceAttrs(appearance: Appearance): { html: string; colorScheme: string } {
  return appearance === "light"
    ? { html: ' data-scheme="light"', colorScheme: "light" }
    : { html: "", colorScheme: "light dark" };
}
