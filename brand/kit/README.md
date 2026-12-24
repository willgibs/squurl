# Squurl brand kit

Read `BRAND.md` first. These are the masters; do not edit the SVGs. If the mark, a dot rule or a color needs to change, that is Will's decision.

| Path | What |
|---|---|
| `mark/` | The solid S (`currentColor`, light and dark) and `halftone/`, the three dot cuts. |
| `icon/` | The app icon's tiles (halftone and solid, dark and light) and `layers/`, the ground and the mark apart. `collection-file.svg` is the icon of a collection saved as a file, and `collection-file-small.svg` the same at 16 and 32 px. |
| `wordmark/` | The wordmark (`currentColor`, light and dark). Never retyped. |
| `type/` | Hanken Grotesk, variable, upright, with its license. |
| `tokens/` | The brand's colors and rules as data. The interface's own tokens are in `packages/tokens`. |

Every icon file in the app, the extension and the site is made from `icon/` by `scripts/icons.ts` (`just icons`), never exported by hand: change a master or the script, run it and commit the result. `just lint` fails when a made file is stale. The mark drawn in code (`packages/ui/src/components/BrandMark.tsx`) is held to `mark/squurl-mark.svg` by a test.
