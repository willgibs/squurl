# The Squurl icon

Two masters, drawn by hand:

- `app-icon.svg`: the acorn on its tile, from 32 px up (round 7).
- `acorn-16.svg`: the acorn on an 8 by 8 grid, for 16 px (round 18).

Every other icon file is made from these by `scripts/icons.ts` (`just icons`), never exported by hand: the app's layered `native/App/AppIcon.icon`, the extension's `apps/extension/public/icon/*.png` and the site's favicons and touch icon. Change a master or the script, run `just icons` and commit the result. `just lint` fails when a made file is stale.

In the tinted appearances the app icon's nut is white (the format gives Clear the same value), so the acorn shows on the tinted tile; Default and Dark are unchanged.
