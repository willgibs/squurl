# Squurl C1 "Quiet glass": implementation handoff

Source of truth is the canvas (page "Round 2 · C refined") plus the three files in this folder:

- `tokens.css`: reference palette, then semantic roles for `[data-scheme="light"]` and `[data-scheme="dark"]`, the type scale, spacing, radii, shadows, blur and motion.
- `recipes.md`: CSS for each recurring component, with its states, motion and reduced-motion behaviour.
- `README.md`: this file. It says what is settled, what is a placeholder, and gives contrast ratios.

The three principles behind all of it: the grounds are neutral so saved work reads true; chrome is glass that floats over content and stays out of the way; Ember marks state and nothing else.

## Settled (drawn on the boards; implement as written)

- Light and dark grounds, raised surfaces and all text greys (`--ground` … `--text-tertiary`).
- The glass recipe in both schemes: tint at 72%, blur 30 px with saturate 190%, 0.5 px specular top edge, 0.5 px inner rim, 0.5 px hairline edge, and a two-step lift. The card hover chip uses exactly the same recipe; there is one glass.
- The overlay recipe (palette, and any popover that holds text) in light: tint `#FCFCFB` at 94%, blur 30 px with saturate 140%, plus a scrim of `#0F0F10` at 8% behind the palette.
- Search placeholders: `#3A3A3C` in light and `#F2F2F3` in dark. The system clear button is hidden and replaced with a neutral one.
- Ember: `#E5531A` light and `#FF7A3D` dark for rings, switches and agent state; `#B8410F` for Ember text on light grounds; `#C8460F` for fills under white text. Its use is limited to selection, keyboard focus, a switch that is on, and an agent that is working.
- The focus ring (1.5 px inset plus a 3 px halo at 20% light or 22% dark) and the selection ring (2 px, 2 px clear of the card, radius 14) with a 24 px tick on the ring's top-right corner.
- Type: the system font, sizes 11 / 12 / 13 / 15 / 17 / 20 / 28, weights 400 / 500 / 600, tabular figures. 11 px is only for section labels, key caps and the board size readout.
- Radii 4 / 6 / 8 / 10 / 12 / 14 / 16 / 20 / full. Spacing on a 4 px grid. The 1440 px window layout: 8 px insets, a 196 px rail, 16 px gutters and 4 columns.
- Card shadows at rest and on hover in light, the dark card shadow at rest, the panel shadow, and the board object shadow in light.
- Motion: every duration and curve in `tokens.css`. It is documented on the C-System board. No motion was drawn as animation, so tune it in the build (see below).

## Placeholders (not drawn on a board; the system implies them but they are unconfirmed)

- Dark scrim (`rgba(0,0,0,.40)`), dark overlay tint (`rgba(44,44,46,.94)`), dark overlay shadow, dark card hover shadow, dark board object shadow, dark switch-off track, dark `--panel-shadow`.
- Blur-up image load: a 16 px blur on a 32 px preview with a 240 ms fade.
- Hover and active treatments for buttons (brightness 1.12, scale .98).
- Reduce Transparency fallback (solid `--surface-raised`).
- All motion values are settled in the system but unproven in a running build. Expect to tune the action-bar rise and the shared-element zoom when you see them at 120 Hz.

## Contrast ratios (WCAG 2.x, measured against the actual composite)

Glass ratios give the **worst case**: glass directly over a solid black or solid white tile, with no help from blur averaging.

| Text | Background | Ratio |
|---|---|---|
| Ink `#161616` | ground `#F6F6F5` | 16.7:1 |
| Ink `#161616` | raised `#FFFFFF` | 18.1:1 |
| Ink `#161616` | light glass over black (worst) / over white | 8.1:1 / 16.4:1 |
| Secondary `#5C5C60` | ground / raised | 6.2:1 / 6.7:1 |
| Secondary `#5C5C60` | light overlay (94%) over black (worst) | 5.7:1 |
| Placeholder `#3A3A3C` | light glass over black (worst) | 5.1:1 |
| Placeholder `#F2F2F3` | dark glass over white (worst) | 4.6:1 |
| Tertiary `#6B6B70` | ground / raised | 4.9:1 / 5.3:1 |
| On-glass muted `#3A3A3C` | ground | 10.5:1 |
| On-glass muted `#3A3A3C` | light glass over black (worst) | 5.1:1 |
| Icon `#2C2C2E` (needs 3:1) | light glass over black (worst) | 6.2:1 |
| Segment label `#3A3A3C` | segment track on white | 10.1:1 |
| White | ink button `#161616` | 18.1:1 |
| White | Ember fill `#C8460F` | 4.8:1 |
| Ember text `#B8410F` | ground / raised | 5.1:1 / 5.5:1 |
| Ember `#E5531A` (non-text, needs 3:1) | ground | 3.5:1 |
| Dark primary `#F2F2F3` | ground `#0F0F10` / raised `#1C1C1E` | 17.2:1 / 15.2:1 |
| Dark primary `#F2F2F3` | dark glass over white (worst) | 4.6:1 |
| Dark secondary `#A1A1A6` | ground / raised | 7.5:1 / 6.6:1 |
| Dark secondary `#A1A1A6` | dark rail over ground | 6.8:1 |
| Dark tertiary `#98989D` | ground / raised | 6.7:1 / 5.9:1 |
| Dark tertiary `#98989D` | inspector glass over ground | 5.0:1 |
| Tick `#0F0F10` | Ember `#FF7A3D` | 7.4:1 |
| Dark Ember `#FF7A3D` | ground | 7.4:1 |

There are no exceptions: every text pairing reaches 4.5:1 in its worst case.

## Decisions for the owner

1. **"Start a stash"** as the first-run headline (a light squirrel nod at the one brand moment), or a plainer "Start your library".
2. **Agent names** on the boards (Juniper, Kestrel, Nightly export) are invented stand-ins. Real paired apps will show their own names and icons. Confirm that the 30-day activity history on the Agents board is a real product policy.
3. **Agents access levels:** Read, Add, Organise per app, with fixed always-ask rules for Trash, pairing and export. Confirm that this coarse model is enough, or say if per-capability permissions are needed behind a "Custom" option.
