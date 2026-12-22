# The site's design

squurl.com is one long page and a few short ones. It uses the app's own tokens and shows the app's own interface, live, instead of pictures of it. The values are in `apps/site/src/client/site-tokens.css`, and the code cites these sections by number ("site.md §1").

## 1. Page frame

- Content is at most 1,440 px wide; the ground fills the rest.
- A chapter is a heading on the left and its content on the right. Every heading starts on the same line down the page.
- One distance, 128 px, separates every block. On a phone it is 72. There are no lines between chapters: the space carries the rhythm.

| Width | What changes |
|---|---|
| 1,200 and up | Margins 64, heading column 360, gap 64 |
| 1,024 to 1,199 | Margins 48, heading column 300, gap 48 |
| 768 to 1,023 | Margins 40. The heading sits above its content and is not pinned |
| Under 768 | One column. A still picture stands in for the live window |

## 2. Type

The system font, as in the app. A headline is 64/68 and a chapter heading 40/46, both semibold; on a phone 36/40 and 30/35. Text never runs wider than its measure: 900 px for the headline, 640 for the line under it, 720 for a paragraph.

## 3. Surfaces

A white page, with one soft gray for the frame around the window, the privacy panels and the closing block. The pairing panel (component recipes §15) sits on a plate of the same gray.

## 4. Controls

One ink button, Download for Mac. Everything else is quiet: links have no underline and darken on hover. The keyboard's focus ring is Ember.

## 5. The window

- It is the app itself, running on a sample library in the page. Nothing in it is a picture made to look like the app.
- The page first shows a still of the app's first frame at the same size. When the app has drawn, the still fades and nothing moves.
- The app takes no key, click or scroll until the visitor clicks into it, and gives them back on Escape or when the pointer leaves.
- On a phone or a touch screen the app is never loaded.

## 6. Motion

- From 1,024 px a chapter's heading stays in view while its content passes, and stops at the end of its own chapter.
- Nothing else moves with the scroll. There is no parallax and nothing appears as you reach it.
- With Reduce Motion on, every transition is a short fade. The headings still pin, since that is position and not animation.

## 7. Words

[`words.md`](words.md) covers them. They live in `apps/site/src/content`.

## 8. Never

- A control in the window covered by another control.
- A heading that leaves its column, or crosses into the next chapter.
- A shift when the app replaces the still.
- Ember for anything but state, as in the app: focus, a selection, a switch that is on.
