# Design principles

The brief behind every decision about how Squurl looks and behaves.

## In the owner's words

Squurl began as three directions on a board. Two were built on one-bit dithering and pixel type. The third, C, was close to macOS and quiet. Will chose the third:

> I think I actually prefer C's direction, where everything seems pretty polished and seamless and allows all of the content items/visuals to take the stage, rather than trying to fight for attention as the interface. With so much going on across the included content in the app, the interface should be supplementary with feature-rich minimalism rather than trying to instill its own opinionated branding into the experience. However, we still want that somewhat sophisticated and polished refinement, so we can showcase this as a beautiful portfolio project, not just a plain, basic frame around content. While C is directionally correct, there is still tons of room to improve.

## The principles

1. **Content takes the stage.** Saved items are the color and the personality on screen. The interface never competes with them.
2. **Feature-rich minimalism.** Everything is there, and little of it is visible at rest. Controls appear where and when they are needed.
3. **Polished, not plain.** Sophistication comes from material, spacing, type and motion. It does not come from decoration or from branding inside the experience.
4. **American English.** The product's words, in the interface, the site, the extension, the command line and what agents read, are American English: organize, color, canceled, center.

## What follows from them

- **Neutral grounds.** The chrome has no color cast, so what a person saved reads true.
- **One accent, for state only.** Ember marks a selected item, keyboard focus, a switch that is on and an agent at work. Buttons are ink or neutral.
- **Content runs edge to edge**, under floating glass controls.
- **A picture has no caption at rest.** Its source and its actions appear on hover, selection or focus.
- **A movement begins where things stand.** Nothing jumps first, and a second press halfway goes on from there.
  It is judged by its first frame after the press, one in the middle, and that second press.
- **The system font**, with figures that line up.
- **The brand is a light touch.** The S appears on the app icon, in About and where an empty library starts. It is never a control's icon.
- **Plain names.** Library, Collections, Boards, Inbox, Trash.
- **What a person hands out is as it is.** A picture, a board or a PDF that goes to others looks the same whatever its maker's own display is set to: a larger text, Increase Contrast, the size of the window.
- **Nothing is promised that is not there.** What Squurl does not do yet is not shown.

## Where it is written down

- [`packages/tokens/src/tokens.css`](../../packages/tokens/src/tokens.css) holds every visual value. Its tests hold the contrast of each text on each ground, with glass over pure black and pure white as the worst case.
- [`components.md`](components.md) has the recipe for each component, [`site.md`](site.md) the site's layout, and [`words.md`](words.md) how Squurl writes.
- [`brand/kit/BRAND.md`](../../brand/kit/BRAND.md) covers the mark and the wordmark.
