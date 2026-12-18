# squurl.com: implementation handoff (round 7, approved by Will)

One page. The source is canvas page “Round 7 · Site, combined” (board R7-Site; R7-Site-Dark is an option, not approved). Values come from `icongen/site.py` and `site7.py`. Load the app’s `tokens.css`, then `site-tokens.css`. The page uses the app’s own components for the live window, the fragments and the pairing panel; build them from `recipes.md`, never as look-alikes.

**Drawn** means it is on a board. **Specified** means I am deciding it here because no board shows it.

## 1. Page frame

| Width | Margins | Body layout | Hero window | Nav |
|---|---|---|---|---|
| > 1440 | Content stays 1440 wide and centred; the page ground fills the rest (specified) | as at 1440 | as at 1440 | as at 1440 |
| 1440 (drawn) | 64 | Heading column 360, gap 64, content column 888 | Frame 1312 wide (padding 40), window 1232 × 760, live | Full: logo, four links, Download |
| 1200–1439 (specified) | 64 | Same columns; the content column shrinks | Window = width − 128 − 80, height = width × 760/1232, live | Full |
| 1024–1199 (specified) | 48 | Heading column 300, gap 48 | Same rule | Links reduce to Features, Privacy, Download |
| 768–1023 (specified) | 40 | **Stacked**: heading above content, full width; pinning off | Same rule; rail hidden below a 960 px window | Logo + Download + menu button |
| < 768 (drawn at 390) | 16 (text blocks 20) | Stacked; fragment grids of three or more columns become one column | **Poster only**, no live app (§5) | Logo + menu button (44 × 44) |

- Vertical rhythm is one value, `--site-rhythm` 128, between every block at ≥ 768: hero stage to the first chapter, chapter to chapter, last chapter to the closing block. Below 768 it is 72 (specified).
- Chapter (drawn): `display: grid; grid-template-columns: 360px minmax(0,1fr); gap: 64px; padding: 0 64px; align-items: start`. Left: eyebrow over heading, gap 14, padding-top 4. Right: paragraph (max 720) then fragment, gap 32.
- There are no hairlines between chapters; whitespace carries the rhythm.

## 2. Type (system font; `--font-ui`)

| Style | Desktop | Phone | Colour |
|---|---|---|---|
| Logo “Squurl” | 17/24 · 600 | 16/24 · 600 | `--text-primary` |
| Nav link | 14/20 · 500 | (in menu) 17/24 · 500 | `--text-secondary` |
| Hero headline | 64/68 · 600 · −1.8 · balance · max 900 | 36/40 · 600 · −0.9 | primary |
| Hero lede | 20/30 · 400 · max 640 | 17/26 (specified; drawn 17/25) | secondary |
| Eyebrow | 14/20 · 600 | same | secondary |
| Chapter heading | 40/46 · 600 · −0.9 · balance | 30/35 · 600 · −0.6 | primary |
| Chapter paragraph | 20/30 · 400 · max 720 | 17/26 | secondary |
| Fragment title (h3) | 17/24 · 600 | 15/20 | primary |
| Body (points, panels) | 15/24 | same | secondary |
| Privacy panel title | 20/26 · 600 | 17/24 | primary |
| Small print | 13/20 | same | secondary |
| Primary button | 16/20 · 600 | same | `--button-ink-text` |
| Secondary button | 16/20 · 500 | same | primary |

Tabular figures for any numbers (`--numeric`). Text never exceeds its max measure.

## 3. Surfaces (light; dark in brackets, dark is an option)

- **Page:** `#FFFFFF` (`#0F0F10`).
- **Soft band:** `#F6F6F5` (`#161618`), used for the hero frame and the closing block.
- **Hero frame:** padding 40, radius 20, `--site-band`, `inset 0 0 0 0.5px var(--line-hairline)`.
- **Window:** radius 16, `--site-window-shadow`. Inside, the app at its own tokens.
- **Fragment panels:** radius 14, `--surface-raised`, `--panel-shadow`, padding 20; fragment grids gap 16. The collect panels are 176 px tall.
- **Privacy panels:** three in a row, gap 32, padding 24, radius 14, `--site-band`, hairline inset 0.5 px.
- **Consent plate:** the pairing panel (recipes §15, §15a) sits on a plate: padding 32, radius 20, `--site-consent-ground`. Agents layout: `grid-template-columns: minmax(0,1fr) 524px; gap: 40px`; points first, plate second. Each point is padding 16 0 with `inset 0 0.5px 0 var(--line-hairline)` on top. In dark, the panel’s app tile is `#4A4A4E` with an inset 0.5 px `rgba(255,255,255,.22)` edge.
- **Closing block:** full-bleed `--site-band`, margin-top 128. Inner padding 120 64, centred, gap 24. Content in order: the app icon (drawn at 128, shown at 96), heading, lede (max 560), buttons (gap 12), small print.
- **Footer:** padding 40 64, `inset 0 0.5px 0 var(--line-hairline)`. Left: the wordmark (17 high; since 2026-12-18 in place of the acorn and a typed name), then a small-print line 8 px after. Right: links 13 secondary, gap 28.

## 4. Controls

- **Primary “Download for Mac”** (drawn): height 52, padding 0 24 0 18, radius 26, gap 10, 18 px download glyph, `--button-ink`. Shadow `inset 0 0.5px 0 rgba(255,255,255,.2), 0 1px 2px rgba(0,0,0,.2), 0 8px 20px -8px rgba(0,0,0,.35)`.
  - Hover `#3A3A3C`; pressed `#2C2C2E` with scale .98 (drawn). Dark hover and press use `--button-ink-hover` and `--button-ink-press` (specified).
  - Focus ring `0 0 0 2px var(--site-page), 0 0 0 4px var(--accent)` (drawn).
  - After the click: label “Downloading Squurl… open it from Downloads” on `#F1F1EF` (drawn). On a device that isn’t a Mac it reads “Send this page to your Mac” and opens the share sheet (drawn).
- **Secondary “Add to Chrome”** (specified states): 52 tall, padding 0 22, radius 26, `inset 0 0 0 1px var(--line-in-capsule)`. Hover adds `--fill-control`; pressed scale .98; same focus ring.
- **Nav “Download”:** ink, 36 tall, padding 0 16, radius 18, 14 px. Hover and press as the primary.
- **Nav links** (specified): rest secondary; hover primary; focus ring as above with radius 6 and 4 px padding; no underline.
- **Live hint** (drawn; placeholder): inline-flex, 36 tall, padding 0 16 0 12, radius 18, `--site-band` plus hairline, 13 px secondary. “This is the app itself.” is primary 600. The dot is 8 px `--site-live-dot` with a 3 px `--site-live-dot-ring`, static (no pulse). It sits 20 px under the frame. It fades out over `--dur-crossfade` after the first interaction inside the window (specified).

## 5. Hero window: poster and live app

- **Size:** see §1. The aspect ratio is fixed at 1232:760 by the container, so swapping never shifts layout.
- **Poster (≥ 768):** a still render of the live app’s exact first frame at the same CSS size, @2x, AVIF with a PNG fallback. It shows the sample library with one card already in its hover state. It must match the live first frame pixel for pixel.
- **Swap:** the live app mounts beneath the poster. When it has painted its first frame, the poster fades out over `--dur-crossfade` (160 ms) with `--ease-standard`. Nothing moves. With Reduce Motion it is a `--dur-reduced` crossfade.
- **Toolbar in a narrow window:** lay it out for the visible width. Keep the mode capsule; show search only if at least 200 px fits beside it; show the actions group only if mode + 300 px search + actions fit. Never overlap.
- **Phone (< 768):** no window. Show a still on the soft band, inset 16, padding 16, radius 20: two columns of library cards with gap 10, the right column offset −36 px, cropped to 236 px high. It is not interactive.

## 6. Motion

- **Pinned chapter headings** (specified): at ≥ 1024 the heading cell stretches the full chapter height and its inner block is `position: sticky; top: var(--site-pin-top)` (96). It stops at the bottom of its own chapter, so its last line never passes the end of that chapter’s content, and two headings never overlap. Turn pinning off when the chapter content is shorter than the heading plus 96, and below 1024.
- **Must not move:** the hero headline, the window frame, every fragment, the pairing panel, the closing block. There is no scroll-linked animation, parallax or reveal-on-scroll.
- **Buttons:** colour over `--dur-hover-in` / `--dur-hover-out` with `--ease-standard`; press scale over `--dur-select`.
- **Reduced motion:** pinning stays (it is position, not animation). All transitions become `--dur-reduced` crossfades; the press scale is off.

## 7. Strings, in order (◆ = invented or placeholder, to confirm with Will)

1. Nav: “Squurl” · “Features” · “Agents” · “Privacy” · “Chrome extension” · “Download”
2. Hero: “Keep every design reference in one place, on your Mac.” · “Save images, links and posts. Find them again by word, colour or likeness. Free, private, and all on your Mac.” · “Download for Mac” · “Free · Requires macOS 26 · Chrome extension”
3. ◆ Hint: “This is the app itself.” “Scroll it, click a card, open one.”
4. Collect: “Collect” · ◆ “Save it the moment you see it” · “Drop files onto the window, paste with ⌘V, right-click any image in Chrome, or share from your iPhone. Saves made while Squurl is closed arrive in the Inbox next time you open it.” · “Drop” · “Paste” · “⌘” “V” · “Save from Chrome” · “Copy image” · ◆ “Save to Squurl” · “Inspect” · “From your iPhone” · “Share any image or link to Squurl. It waits in your Inbox.”
5. Organise: “Organise” · ◆ “Order when you want it, room to think when you don’t” · “Collections keep things in order. Boards are an infinite canvas for moodboards. Tags cross the lines between them, and the Inbox holds what you haven’t sorted yet.” · “Collections” · “Boards” · “Tags” · “poster” “grid” “wayfinding” “serif” “packaging” “green” · “Inbox” · “New saves land here until you file them, so nothing gets lost in the pile.”
6. Find: “Find” · ◆ “Find it by what it looks like” · “Search by text, including the words inside images. Search by colour. Search by likeness, starting from any save. All of it is worked out on your Mac.” · “Vermilion” · “poster” · “By text” / “Including words inside images” · “By colour” / “Pick one, or pick from screen” · “By likeness” / “More like the one you’re looking at”
7. Agents: “Agents” · ◆ “Your AI agent can help, on your terms” · “MCP is built in, so the agent you already use can search and organise your library. It only happens if you say so.” · “Off until you turn it on” / “Agents can’t reach your library until you allow it in Settings.” · “Each app asks once” / “You see which app is asking, and where it lives on your Mac.” · “You choose how far it goes” / “Read, Add or Organise. Nothing can delete for good.” · “Every action is logged” / “See what happened, and undo any of it.” · the pairing panel copy exactly as recipes §15 and §15a.
8. Privacy: “Privacy” · ◆ “Your library stays yours” · “There is nothing to sign up for and nothing to pay. Your library, its search and its colour index live on your Mac, and nothing is sent anywhere.” · “No account” / “Open it and start. There is nothing to sign up for.” · “No subscription” / “Squurl is free.” · “Nothing leaves your Mac” / “Your library, its search and its colour index all live on your Mac.”
9. Close: “Get Squurl” · “Free, for Mac. Add the Chrome extension to save from the web in one click.” · “Download for Mac” · ◆ “Add to Chrome” · “Requires macOS 26”
10. Footer: “Squurl” · “A free Mac app for design references.” · “Download” · “Chrome extension” · “Privacy” · ◆ “Made by [maker’s name]”
11. Phone only: hero lede “Save images, links and posts. Find them again by word, colour or likeness.” · ◆ “Send this page to your Mac” · “Squurl runs on the Mac. Share this page to it, or come back on your Mac.”

## 8. Never

- A control in the hero window covered, even partly, by another control. The page edge may crop; nothing else may.
- A heading column that stops lining up from chapter to chapter, or a pinned heading that crosses into the next chapter.
- Text wider than its measure (900 hero, 640 lede, 720 paragraph, 560 closing lede).
- A layout shift when the live app replaces the poster, or a poster that differs from the app’s first frame.
- Ember anywhere except focus rings and the find field’s focus state inside the fragment.
- Tracking, analytics, cookie banners, testimonials, numbers, press logos or pricing.