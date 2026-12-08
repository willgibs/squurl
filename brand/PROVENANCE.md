# Provenance

One line for every sample image, still or picture committed to this repository: what it is, where it came from and under what terms.

- `apps/site/src/static/still/hero-light.webp`, `apps/site/src/static/still/hero-light@2x.webp`: the squurl.com hero still, light. A screenshot of our own app (the `/demo` page) drawing our own generated sample art, made by `apps/site/scripts/stills.ts`. Original work, no third-party content.
- `apps/site/src/static/still/hero-dark.webp`, `apps/site/src/static/still/hero-dark@2x.webp`: the same still in the dark scheme, made the same way. Original work, no third-party content.
- `brand/icon/app-icon.svg`: the Squurl app icon from the round 7 brand boards. Original work by the project.
- `brand/icon/acorn-16.svg`: the Squurl acorn redrawn on an 8 by 8 grid for 16 px, from the round 18 boards. Original work by the project.
- `native/App/AppIcon.icon/Assets/*.svg`, `apps/extension/public/icon/*.png`, `apps/site/src/static/favicon-*.png`, `apps/site/src/static/apple-touch-icon.png`: the app's, the extension's and the site's icons, made from the two masters above by `scripts/icons.ts` (`just icons`). Original work by the project.
- `apps/site/tests/site.spec.ts-snapshots/home-*.png`: screenshot baselines of our own home page (the hero still masked). Original work.
- `apps/workbench/src/shell/media/dusk.mp4`: a 4 s, 320 by 180 clip of a sun setting over a bay, with a soft 220 Hz tone, for the focused view's video stories and tests. Drawn frame by frame and encoded by `apps/workbench/scripts/sample-media.mjs` (ffmpeg). Original work, no third-party content.
- `apps/workbench/src/shell/media/dusk-long.mp4`: one still of the same scene held for 65 minutes (a frame every 2 s), for the story of a video over an hour. Made by the same script. Original work.
- `apps/workbench/src/shell/media/bounce.gif`: a 2.4 s, 160 by 120 loop of a bouncing ball, for the focused view's animated-picture stories and tests. Drawn frame by frame by the same script. Original work.
- `docs/spikes/assets/dither-tiles.png`, `docs/spikes/assets/dither-reveal-frames.png`, `docs/spikes/assets/dither-pieces.png`, `docs/spikes/assets/dither-dissolve-midway.png`: screenshots of the output of our own dither spike (`spikes/dither/`, findings in `docs/spikes/dither.md`), made by its `npm run shots`. Generated patterns and shapes only. Original work, no third-party content.
- `docs/spikes/assets/masonry-grid.jpg`, `docs/spikes/assets/masonry-lasso.jpg`, `docs/spikes/assets/masonry-relayout-mid.jpg`, `docs/spikes/assets/masonry-morph-mid.jpg`, `docs/spikes/assets/masonry-motion-close-mid.jpg`: screenshots of our own masonry spike (`docs/spikes/masonry.md`) in headless WebKit (made by its `scripts/shots.mjs`), showing cards of the spike's own generated art (gradients, shapes and a number). Original work, no third-party content.
