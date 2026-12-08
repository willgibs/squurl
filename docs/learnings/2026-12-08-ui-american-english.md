Story export names are story ids and baseline file names: F3 renamed `Colour`, `ColourRoles`, `Organise` and `TooltipNeighbours` with `git mv` of their baselines.
A string sweep must skip template literals with `${identifier}` inside; rename the identifiers in a separate commit and let tsc find the mismatch.
`packages/tokens` owns `--sq-ref-grey-*`; the interface only uses them, so "grey" in those names stays.
The wire value `cancelled` (pairing outcome) and the MCP method `notifications/cancelled` stay British: they are contract names.
A rename sweep rewrites comments too, which F3 keeps as they are: compare each changed line's code before `//` or `/*` and restore the lines where only a comment changed.
