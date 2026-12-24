# Squurl brand

Status: first kit, 2026-12-17, in the repository since 2026-12-18 (docs/adr/0013). The mark is Will's decision (he picked "F0"). Everything marked **provisional** or **not decided** below is waiting on him; do not settle it yourself.

## The idea

The mark is an S that is also a squirrel's tail: narrow at the root, bushy at the head. It stays a letter first, so it works as an app icon, a favicon and a menu bar item. The brand is deliberately quiet. Squurl holds thousands of other people's images, so the identity stays neutral and lets the content supply all the color and personality.

## What is decided

| Thing | Decision |
|---|---|
| Mark | F0, solid fill. One drawing, `mark/squurl-mark*.svg`. This is the true logo. |
| Icon | The same S built from halftone dots on the graphite tile. The dots are the Mac app icon's own finish; everywhere else the mark is solid (Will, 2026-12-18). |
| In the interface | The mark is the brand's, never a control's icon. Controls use the interface's line icons (Will, 2026-12-18). |
| Wordmark | Hanken Grotesk, weight 640, tracking -0.03em, the r arm trimmed so it stops touching the l. Always use the SVG; never retype it. |
| Color | One flat neutral on the mark. No brand color, no gradient on the mark. |
| Type | Hanken Grotesk, upright only. No serif, no italics. Emphasis in a headline is the same weight; an optional switch tints it with a color taken from the content. |
| Name | "Squurl" in sentences, "squurl" lowercase only in the wordmark. |

## Not decided (stop and ask)

- The light tile (white to pale gray).
- Any lockup of mark and wordmark. The S beside the wordmark's own "s" reads "Ssquurl", so no horizontal lockup is drawn. The social card (tile above wordmark) is a placeholder composition.
- Heading weights and scale, mono type, body copy sizes: these belong to the web design, which is on hold.
- Clear space and minimum sizes are proposals from test renders, not rules Will has seen.

## The mark

- **Solid** (`mark/`): `squurl-mark.svg` uses `currentColor`; `-light` is `#f4f4f2` for dark grounds; `-dark` is `#17171a` for light grounds. PNGs of both at 1024 px tall.
- **Clear space:** 25% of the mark's height on every side (proposed).
- **Minimum size:** 16 px tall solid (proposed). Below 64 px tile, always the solid mark.
- **Do not:** recolor, outline, add a gradient or shadow, rotate or tilt, add an acorn or any extra shape to it, stretch it, set it in a circle, pair a round head with a thin tail (it reads as something else), or redraw it. If it needs a change, ask Will.

## The icon (halftone)

The icon is the same outline filled with dots on a hex lattice. Dot size ramps from small at the root to large at the head, so the picture "builds" along the tail.

| Cut | Use at tile size | Pitch | Dots |
|---|---|---|---|
| display | 256 px and up | 3.3 | 275 |
| standard | 128 to 255 px | 3.8 | 201 |
| small | 64 to 127 px | 5.4 | 101 |
| solid | under 64 px | n/a | n/a |

Rules (all from `tokens/tokens.json`): hex lattice; radius = pitch/2 x (lo + (1 - lo) x t^0.70) where t runs 0 at the root to 1 at the head; a dot is kept only if the whole circle sits inside the S outline and is at least `rmin`; circles only, never merged or squared; one flat color. The three cuts are one drawing at three densities, not three marks.

Tile: superellipse (exponent 5, radius 46 in a 100 unit box), graphite gradient `#2d2d33` to `#0e0e11`, a faint top sheen and a white hairline rim. The mark's longer side is 62% of the tile, centered on its bounding box.

## Color

Neutrals only: graphite `#0e0e11`, paper `#f4f4f2`, ink `#17171a`, and the tile gradient. There is intentionally no brand accent. Color on screen comes from the content (palette sampling from the saved items). The interface's own accent (the repo calls it Ember) is a state color for selection and focus and is not part of the brand.

## Type

Hanken Grotesk is a variable font under the SIL Open Font License. Self-host it from `type/` (no Google Fonts requests; Squurl makes no automatic network calls except the update check). Weight 640 is fixed for the wordmark. What the paused marketing prototypes used, for reference only: headings in the 450 to 560 range with tracking near -0.03em, body at 400, small mono labels. None of that is signed off.

## Where each piece is used

| Place | What |
|---|---|
| The Mac app's icon | The halftone **display** cut, flat, on the graphite tile. macOS draws one file at every size; this cut keeps its shape down to 16 px. |
| The site, where the app icon is shown large | `icon/app-icon.svg` |
| The extension, favicons, the touch icon, any tile under 64 px | `icon/app-icon-solid.svg` |
| A collection saved as a file (`.squurl`), in Finder | `icon/collection-file.svg`: a page of pictures in the kit's neutrals, without the mark. **Provisional.** |
| Settings > About | The solid mark on the tile |
| The empty library's start | The solid mark, in the text color |
| The site's header and footer | The wordmark alone |

The interface itself uses the system font. Hanken is for brand surfaces, and no page uses it yet beyond the wordmark's outlines; whatever first ships the font files adds them to `THIRD-PARTY-NOTICES.md` and `.json`.
