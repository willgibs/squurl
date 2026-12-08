`docs/parity.yaml` now has a status `later` (not in 1.0, outside the count); `just parity` counts only the other rows.
A kept row needs `reference:` (the reference product's wording) and may carry `after_1_0:` (a list of what waits); `title:` says what 1.0 does.
Reword by script, not by hand: 32 rows, fixed order of fields (`title`, `reference`, `after_1_0`).
Biome formats YAML too: a double-quoted string holding an inner `\"` is rewritten single-quoted (`''` for an apostrophe), so `just lint` fails until `pnpm exec biome format --write` runs.
