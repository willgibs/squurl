# Component recipes

How each part of the interface is built. The code cites these sections by number ("recipes §4").

The CSS here is the shape of each part, not a copy of the code: `packages/ui` and `packages/app` add states, narrow windows and edge cases. Names are short for reading. Each token (`--fill-control`) is `--sq-fill-control` in `packages/tokens/src/tokens.css`, where its value is.

Two rules hold everywhere:

- **Ember is state only.** It is allowed on: a selected item, keyboard focus, a switch that is on, an agent that is working. Nothing else, ever. Buttons are ink or neutral.
- **Text on glass is `--text-on-glass` or `--text-on-glass-muted`.** Never secondary or tertiary gray, because glass can sit over any color. The contrast tests in `packages/tokens` check each pairing over pure black and pure white.

Motion uses two curves: `--ease-standard` for small reveals and `--ease-travel` for anything that moves position. Under Reduce Motion, `tokens.css` turns every duration into `--dur-reduced` (120 ms) and every movement into an opacity crossfade. Saved pictures never animate their color or crop on hover.

---

## 1. Glass capsule (base material)

```css
.glass {
  background: var(--glass-tint);
  -webkit-backdrop-filter: var(--blur-glass);
  backdrop-filter: var(--blur-glass);
  box-shadow: var(--glass-shadow);
  border-radius: var(--radius-capsule);
  color: var(--text-on-glass);
}
/* Fallback when backdrop-filter is unavailable or Reduce Transparency is on */
@supports not (backdrop-filter: blur(1px)) {
  .glass { background: var(--surface-raised); }
}
@media (prefers-reduced-transparency: reduce) {
  .glass { background: var(--surface-raised); -webkit-backdrop-filter: none; backdrop-filter: none; }
}
```

Layers, outside in: hairline edge (0.5 px), two-step lift shadow, inner rim (0.5 px white), specular top edge (0.5 px). Nothing about glass animates.

## 2. Toolbar

Three separate capsules floating over the grid. They never form a bar.

```css
.toolbar {
  position: absolute; top: var(--toolbar-top);
  left: calc(var(--grid-left) + 12px); right: 28px;
  display: grid; grid-template-columns: minmax(0,1fr) auto minmax(0,1fr); align-items: center;
}
.toolbar .mode    { justify-self: start; display: flex; gap: 2px; padding: 4px; } /* .glass */
.toolbar .search  { width: var(--search-width); height: var(--control-lg); padding: 0 6px 0 14px;
                    display: flex; align-items: center; gap: var(--space-2); }        /* .glass */
.toolbar .actions { justify-self: end; display: flex; align-items: center; gap: 2px; padding: 4px; } /* .glass */

.mode a { height: var(--control-md); padding: 0 14px; border-radius: var(--radius-capsule);
          font: var(--type-ui); font-weight: var(--weight-medium); color: var(--text-on-glass); }
.mode a[aria-current="page"] { background: var(--fill-segment-on); font-weight: var(--weight-semibold);
          box-shadow: var(--segment-on-shadow); }
.mode a:not([aria-current]):hover { background: var(--fill-control-on-glass); }

.icon-button { width: var(--control-md); height: var(--control-md); border-radius: var(--radius-capsule);
               color: var(--icon-default); }
.icon-button:hover { background: var(--fill-control-on-glass); }  /* on glass; off glass use --fill-control */

.search input::placeholder { color: var(--text-on-glass-muted); } /* 3A3A3C light, F2F2F3 dark: 4.5:1 or better over any image */
input[type="search"]::-webkit-search-cancel-button { -webkit-appearance: none; appearance: none; display: none; }
.search .clear { width: 20px; height: 20px; border-radius: 10px; background: var(--fill-control);
                 color: var(--text-on-glass-muted); }               /* neutral clear button; never the system blue one */
.search:focus-within { box-shadow: var(--focus-ring), var(--glass-lift); }
.search kbd { height: 24px; padding: 0 8px; border-radius: 12px; background: var(--fill-control-on-glass);
              font: 500 11px/16px var(--font-ui); color: var(--text-on-glass); }

.divider-v { width: 0.5px; height: 20px; margin: 0 4px; background: var(--line-in-capsule); }
```

The agent button in the actions capsule shows a 16 px line icon in `--icon-default`, like its neighbors. While an agent works it becomes the agent capsule (§11). It stands there once agents are on or an app is paired: a library without them has nothing to press it for, and Settings, the menu bar and the command palette (Settings: Agents) lead there.

Each place in the switcher keeps the room of its heavier form, so only the raised segment moves. What opens from a capsule stands 8 px clear of its glass: a menu, a popover, the search's list; over a bar at the window's foot too.

The search has one name everywhere, by where it looks: "Search the library", "Search the Inbox", "Search Products", in its empty field, to a screen reader, in the panel over other apps, and in title case in the palette. Beside the chip that says "In Products" the field says "Search". Opened, the field grows to the actions capsule and nowhere else: what was pressed stays under the pointer.

The four squares are a board's sign and nothing else's: the mode, a board, New Board. All pictures are two pictures, one behind the other, and View is its sliders.

With the sidebar away its toggle comes first: at 92 px, after the window's own three buttons, or at 28 px in a browser's window, which has none (`windowControls` in `host.ts`).

A window under 560 px wide is only ever a browser's (`small-window.css`). One row cannot hold it all there, so the mode switcher stands at the window's foot, 24 px up and in the middle, by its three names. The top row keeps the toggle at the left and the search button, View and Add at the right. The opened search has that row to itself, the selection's bar takes the switcher's place, and a toast stands over it. A finger rests on nothing: the sidebar goes when a row in it, or the page beside it, was tapped.

**Keep** stands at the end of the search capsule, before the clear button, once a search has found something: ink text of 24 px height with no fill at rest. Its 54 px are held as long as something is searched for, so the chips stand still as it comes and goes. It takes no chip’s place: where the word would fold one it is its sign (a magnifier with a check, 24 px), and where that would too it stays away, and ⌘S and File › Keep Search are there. It does not come and go with the letters: it waits for the answer to words that rest, and stays while the next is on its way.

## 3. Sidebar rail and row

```css
.rail { position: absolute; left: var(--window-inset); top: var(--window-inset); bottom: var(--window-inset);
        width: var(--rail-width); padding: 12px 10px; border-radius: var(--radius-window);
        background: var(--glass-rail-tint); /* plus .glass blur and shadow */ }
.rail-section { height: 24px; margin: 20px 0 2px; padding: 0 8px;
                font: var(--type-label); color: var(--text-secondary); }
.rail-row { display: flex; align-items: center; gap: var(--space-2); height: 30px; padding: 0 8px;
            border-radius: var(--radius-row); font: var(--type-ui); color: var(--icon-default); }
.rail-row:hover { background: var(--fill-control); }
.rail-row[aria-current="page"] { background: var(--fill-current); color: var(--text-primary);
                                 font-weight: var(--weight-medium); }
.rail-row .count { margin-left: auto; font: var(--type-caption); font-variant-numeric: var(--numeric);
                   color: var(--text-secondary); }
.rail-row .picture-mark { width: 18px; height: 18px; margin: 0 -1px; border-radius: 5px; overflow: hidden;
                          background: var(--fill-control); /* or the picture's own color, until it is drawn */ }
.rail-row .picture-mark::after { box-shadow: inset 0 0 0 0.5px var(--line-divider); /* over the picture's edge */ }
```

A collection's mark is one picture from it: its cover, or else the first with clear color, since a white page, a gray print or a black photograph says nothing at this size (`markPick.ts`). With five items in it the picture stays until it leaves the collection: a mark is learned. A board's mark is its largest picture with the next two beside it, or alone where fewer than two would be recognized there. A mark takes the 16 px of an icon, so every name starts at one line, and a nested collection's picture sits under its parent's name. An empty collection or board is its outline icon, with no tile round it, and so is one whose pictures are still being read; one that holds only notes, links or words has a few lines of text on it. The search, its chips and the command palette draw the same mark.

A kept search's mark is one picture of what it finds, in a circle, as seen through a lens; for a color the picture that holds the most of it. It is chosen from what the grid or its shelf finds anyway and stays, so the sidebar asks for no search (`searchPictures.ts`). One that finds nothing has the magnifying glass.

**Searches** stand between Collections and Boards once there is one: the first five and the one that is open, then All Searches, which goes to their shelves. They have no counts, since a count would be a search each.

**A row has the menu of its page** on a secondary click, ⌃Return, ⇧F10 and the context menu key: a collection's, a kept search's, a board's. While it is open the row keeps its hover fill. Rename puts the field in the row, where the name was, and nobody is taken from what they look at.

**Hidden** stands above Trash while something is hidden, and as items are dragged, since they can be dropped on it. In the same way Posts stands under Show only in a library with a post.

**In a window narrower than 900 px** the sidebar folds, as beside it two columns would be left. The button in its place, ⌃⌘S, or items that are dragged bring it over the page, from the left edge in `--dur-bar-in`; the page under it does not move. It goes on a press beside it, on Escape, with a row that was chosen by key, and 400 ms after the pointer and the focus have left it, never from under either. Opened by key it takes the focus on the current row. In a wider window it stands as the person left it: folding by itself is not remembered. While the samples show it does not fold, since the way back is in it. Over the page it has the notes at its foot that it has in a wide window; folded away only one is said, that backups fail, at the foot of the page.

**The headings Collections and Boards** lead to those pages, and Searches to their shelves on the first. They look like the headings they are; a pointer brings a small chevron, and on its page a heading is in the primary color. The arrows stop at them on their way through the rows.

**The list fades out** over its last 20 px where it goes on under the foot, and over its first 20 once it is scrolled (`fades.ts`, the Inspector's own way). There is no line above Trash.

**When the sidebar goes or comes** it slides over the window's edge, and the cards, the toolbar and what heads the page go with it, on the grid's own spring (`railSlide.ts`). A card goes straight from where it stood to where it will stand: a new width and its count of columns are one layout. With reduced motion it is there or not.

Only Inbox shows a count at rest. 11 px is allowed only for section labels and key caps; reading text is 12 px or larger. The current row is neutral, never Ember.

**The page of a kept search** is the grid it was made in, with its name over it in the display type, as a collection's page has. Pressing Keep moves the cards down under the name and nothing else; the name is a field with all of it chosen, so the first letter writes over it, and Return, Escape and a press elsewhere each leave it with a name. The line under it says how many items there are. While the field holds something else than was kept it goes on with "Keep Change" in ink and "Put Back" in gray.

## 4. Card (saved item)

```css
.grid { position: absolute; left: var(--grid-left); right: var(--grid-gutter); top: 0; bottom: 0;
        display: flex; gap: var(--grid-gutter); }               /* masonry columns, 4 at 1440 px */
.grid .column { display: flex; flex-direction: column; gap: var(--grid-gutter); flex: 1 1 0; min-width: 0; }

.card { position: relative; border-radius: var(--radius-card); overflow: hidden;
        box-shadow: var(--card-shadow);
        transition: transform var(--dur-hover-out) var(--ease-standard),
                    box-shadow var(--dur-hover-out) var(--ease-standard); }
.card img { display: block; width: 100%; height: 100%; object-fit: cover; }
```

The grid runs under the toolbar. Cards have no caption at rest.

**A card without a picture** is set as type, with no icon at its head, on the raised surface with a 0.5 px edge.
- **Link:** with no title, its address, large, the site in ink and the path in gray, over "Link"; with one, its title over its site. An address too long for its card loses the middle of its path, then of its site, and never the end, which says whose site it is.
- **Note:** about a sentence is set large; more is running type, whole up to twelve lines while the card stays no taller than wide. A title is its first line, semibold. A longer one is its opening: the title or the first line as large as a sentence is, what follows quieter under it, and all of it fades out over the last three lines. A list has no opening and keeps one size. The card's height comes from how much text the core says the note holds (`textAmount`), the column and the type, so nothing measures text to lay out. It is right or one line too tall, so a note sits in the middle of its card and that line is no hole at the foot.
- **File, or a video with no frame:** its extension, large and faint, over its name and size. A missing file is the same and says "File missing".

**A video or an animated picture** says so with a small triangle in its bottom right corner, 9 by 10 px, 10 px from the edges: no ground, no length, no words. Its ink is the light or the dark one, whichever reads on that corner of the still, and only where the corner is light and dark by turns does it get a tight edge in the other tone. The same sign stands on a shelf and in the library beside a board. On a mark and in the small rows (More Like This in the Inspector, the ends of Sort and Rediscover) there is none, and nothing plays; on a board there is none, and it plays under the pointer.
- **Under a pointer that rests** (280 ms, and moving no more than 48 px in them) it plays in its place: from the moment its still shows, without sound, over and over. It fades in over the still (160 ms), the sign fades out, nothing else changes. It ends, and the still comes back (240 ms), when the pointer leaves, the page scrolls, a drag begins, anything comes over the card, or the window loses the focus. One plays at a time.
- **Not** on keyboard focus, where Return opens the save and it plays, nor under Reduce Motion, nor for a card that the page moved under a pointer that did not move.
- **Opened while it plays**, the same video flies to the stage and goes on. A clip under 16 seconds repeats there; a longer one stops at its end.
- What cannot be played stays a still, and says nothing until it is opened.

**What a picture is** stands in one line at its foot, 12 px: its title, medium, from the left, and the site it is from at the right, a little fainter. A long title is cut at its end, not the site.
- **When:** under a pointer that rests for half a second (and moves no more than 48 px in it), and where the keys rest for 150 ms, so an arrow held down passes the cards in silence. Never while the page scrolls or something is dragged. It fades in over 240 ms and out over 80.
- **Its ground** is what lies at the picture's own foot, out of focus, fading upwards, with no glass and no edge: gray stays beside a red cloth, and the lights of a window stay lights. The foot becomes cells of 14 px, each the average of what lies there, and their colors flow into each other with no edge between them. Each color is made lighter or darker only as far as the words on it need for 4.5:1 (`nameGround.ts`). It is drawn at the screen's own pixels, as WebKit shows steps in what it makes larger. Dark parts go toward the foot's own light where it has some, since plain white over a strong color glows. On a clear ground it is the tile.
- **Room:** the site makes way where the title would be cut below 120 px, as on small cards. With less than 120 px for both, or on a card under 96 px high, there is no line.
- **Not** on a card that is set as type or a saved page, which say their own words, nor on a picture with neither title nor source: a file name alone is nothing to say. In the Trash a card says how long it stays.
- VoiceOver hears the site after the card's name, unless the name says it already, and the line itself is not read. In a search a card says only where the words were found.

**A picture with a clear ground**, a logo above all, stands on a tile, or a white one would be lost on white and a blue one on its own blue. The tile is neutral and the same everywhere, in Light and in Dark: it belongs to the picture, not to the window.
- **Which:** light, `#F0F0EE`; dark, `#2C2C2E`, where light would swallow the picture; gray, `#808080`, for the few that are partly white and partly black. The core chooses it from the picture alone (`ClearGround.swift`): the first on which most of its outline has a contrast of 1.6 or better. There is no checkerboard: it says "clear" and shouts.
- **A window with its shadow,** as macOS cuts one out, and a thing cut out of a photograph go on light. They are broad, so what is on them is seen too, and their own shadow or shading is outline enough. A white sheet without a shadow goes on dark.
- **Not a tile:** a photograph with round corners, an app's icon, or a picture with a hair of nothing at its edges. They cover their place.
- **Room:** on a card, a shelf and in the small rows the picture takes 88 of 100 of the width and the height, since most logos are cut to their last pixel. In a mark or a thumbnail it is seen whole, never cropped. Opened it keeps its true size and the tile reaches 24 px past it, 12 where it fills the stage, with no hairline round it.
- **On a board** it fills its place on its tile, as a person arranged it, and an exported picture shows the same.
- The tile is the item's `color` in the API, so whatever draws that behind a picture has it already; `tileOf` (`@squurl/data`) tells it from an average. The picture's own colors are in its palette, by which a search for white finds a white logo.

**A saved page** (a link with a picture of its page) is the page's picture over a foot on the raised surface. The picture shows its top: never lower than 0.36 of its width, never taller than 1.25, and what is past that is cut at the bottom, or evenly at the sides. The foot says the title on one line and the site under it in gray, with the arrow of a link; with no title, the site over the rest of its address. One hairline runs around the card and between the two, so a white page has an edge on the white of the foot. The foot is 45, 50 and 59 px high at the three sizes.
- **On a board** the foot follows the root of the card's area, so pages of one area say their names in one size, and it grows and shrinks with the card. A page is not cropped there.
- **As a tile of a given height** (a shelf, the ends of Sort and Rediscover) it is as wide as its picture is whole. Under 130 px high the picture stands alone.
- **As a collection's mark** the picture stands alone. **In the focused view** it is large, with the card's hairline, and its address opens the page.

| px | Small | Medium | Large |
|---|---|---|---|
| Inset, top and side | 12, 13 | 14, 16 | 18, 20 |
| Large words | 16 / 21 | 19 / 25 | 24 / 31 |
| Running words | 13 / 20 | 14 / 21 | 16 / 24 |
| Extension | 22 / 26 | 28 / 32 | 36 / 40 |

**Hover:**
```css
.card:hover { transform: translateY(var(--lift-hover)); box-shadow: var(--card-shadow-hover);
              transition-duration: var(--dur-hover-in); }
.card .overlay { opacity: 0; transition: opacity var(--dur-hover-out) var(--ease-standard); }
.card:hover .overlay, .card:focus-within .overlay { opacity: 1; transition-duration: var(--dur-hover-in); }

.chip { /* the glass recipe exactly, at a smaller size */
        background: var(--glass-chip-tint); -webkit-backdrop-filter: var(--blur-chip); backdrop-filter: var(--blur-chip);
        box-shadow: var(--chip-shadow); color: var(--text-on-glass); }
.card .actions { position: absolute; top: 10px; right: 10px; display: flex; gap: 2px; padding: 2px;
                 border-radius: 16px; }                        /* .chip; three 28 px buttons: Open, Add to collection, More */
.card .source  { position: absolute; left: 10px; bottom: 10px; height: 28px; padding: 0 10px 0 8px;
                 border-radius: 14px; font: var(--type-caption); }   /* .chip; "Web page · 3 Mar" */
```

**Selected:**
```css
.card[aria-selected="true"]::after { content: ""; position: absolute; inset: var(--selection-ring-offset);
  border-radius: var(--radius-group); box-shadow: var(--selection-ring); pointer-events: none; }
/* the ::after must live on a wrapper without overflow:hidden */
.card .tick { position: absolute; top: -11px; right: -11px; width: 24px; height: 24px; border-radius: 12px;
              background: var(--accent); color: var(--accent-on);
              box-shadow: 0 0 0 2.5px var(--ground), 0 2px 6px rgba(0,0,0,.5);
              transform: scale(var(--scale-tick-from)); opacity: 0;
              transition: transform var(--dur-select) var(--ease-standard), opacity var(--dur-select) var(--ease-standard); }
.card[aria-selected="true"] .tick { transform: scale(1); opacity: 1; }
```

The tick straddles the ring's top-right corner, so it never covers artwork text. The ring draws in `--dur-select`.

**Keyboard focus** on a card uses the same ring geometry with `--focus-ring` in place of `--selection-ring`.

## 5. Selection action bar

```css
.selection-bar { position: absolute; bottom: 24px; left: var(--grid-left); right: var(--grid-gutter);
                 display: flex; justify-content: center; pointer-events: none; }
.selection-bar > [role="toolbar"] { pointer-events: auto; height: var(--control-xl); padding: 0 6px;
  display: flex; align-items: center; gap: 2px; border-radius: var(--radius-capsule); /* .glass */
  transform: translateY(var(--rise-bar)); opacity: 0;
  transition: transform var(--dur-bar-out) var(--ease-travel), opacity var(--dur-bar-out) var(--ease-travel); }
.selection-bar.is-open > [role="toolbar"] { transform: none; opacity: 1;
  transition-duration: var(--dur-bar-in); }
.selection-bar .count { padding: 0 6px 0 12px; font-weight: var(--weight-semibold); font-variant-numeric: var(--numeric); }
.selection-bar .action { height: 36px; padding: 0 12px 0 10px; border-radius: 18px; gap: 6px;
                         font-weight: var(--weight-medium); }
.selection-bar .action:hover, .selection-bar .action.is-primary { background: var(--fill-control); }
```

Order: count, Clear, divider, Add to Collection, Tag, divider, then icon-only Move to Trash; in Hidden, Unhide before it. Hide is in the menus. It rises 12 px when the first item is selected: after a single click only once 250 ms have shown that it was not the first of two, else at once. It drops straight down when the selection clears. After a look at the one item selected, its ring stands alone until something is chosen again.

### 5a. A board's bar

The same capsule at the foot of an open board (`packages/app/src/boards/BoardBar.tsx`), and always there: what it holds changes, the glass does not come and go. Nothing chosen: the five tools, 36 px each, the one in hand with the segment surface. Something chosen: count, Clear, divider, what can be done with it, divider, then Open and Order as icons, and Remove at the right end. Words: face, four sizes, Bold, Align, Color, divider, Remove.

- **From one to the other:** the ends travel apart or together about the middle, `--dur-bar-in` on `--ease-travel`. What leaves fades where it stood, inside the glass: 80 ms, or 40 when the bar narrows, since what stays comes over it. What comes waits until the glass is nearly as wide as it will be (85 ms, 50 when narrowing) and takes 110. What both forms have moves with the glass and never blinks. Under Reduce Motion it changes where it stands.
- **Too narrow:** words fold to their icons one after another, first Remove, then the second and the first action, then "selected"; the font's name becomes "Ag", and the sizes a menu. At 720 with the library open there are 364 px, and every form fits.
- **Colors** (over the bar, 14 px above it): eight 28 px swatches in a row under "On this board", then "In its pictures", then a field for six digits. For words "Ink" comes first: two inks that change with the appearance, their swatch halved to show both, then a black and a white that never do.
- **While a hand is on the board** the bar holds still. It leaves with the other controls after two seconds without a move, unless something is chosen.

### 5b. What a picture is there for

A caption under a picture on a board, "Type · how the numerals sit" (`packages/canvas/src/take.ts`), and the panel that says it (`packages/app/src/boards/TakePanel.tsx`).

- **The caption** is 13 on 18 px in the board's own measure, 8 px under the picture and as wide as it, never less than 120 px, and wraps. It is quieter than words somebody wrote on the board, and grows and shrinks with it. Nothing said, nothing drawn, and nothing else moves.
- **Not This** has a disc with a bar cut out of it before the words, in the caption's own ink: told from the others at a glance, without a color, and the picture itself is left alone.
- **It belongs to the picture:** it moves, is copied and is laid out with it, it shows while the board is presented, and the board's picture and PDF carry it. A layout leaves room for it.
- **The panel** opens over the bar from "Take…" or with W: six words, more than one if need be, each with its letter, and one line of one's own. There is no Done: what is said stands under the picture at once, Return or Escape closes, and all of it is one undo. The board moves only when the panel would lie over the picture or its caption.

### 5c. Words and arrows on what lies under them

Words without a color of their own, frame titles and arrows are in the appearance's ink on the bare board. On a picture or a color they take the light or the dark ink, whichever reads there, in both appearances (`packages/canvas/src/ink.ts`).

- **On a color a person has chosen** the light ink stays as long as white has 4:1 there, then the dark one takes over: on middle tones the formula favors black, and the eye does not. With Increase Contrast it is whichever has more. A color's own hex follows the same rule (`inkOnColor`), softened where that still has 4.5:1.
- **Over an edge** the ink changes where one thing ends and the next begins, to the pixel. An arrow is looked at along its line, not in its box. A piece of it under 14 px keeps the ink beside it.
- **An arrow's head** is one piece in one ink: that of its line where both lie on one thing, unless it would be lost there.
- **A soft shade** lies under words and lines only on a picture that is light and dark by turns, never on a plain color or the bare board.
- **In the hand** they keep their inks, and settle when they are let go. An arrow being drawn, or turned by one of its ends, reads at every moment. From far, on covers and in a board's picture they are the same.

### What moves on an open board

A video or an animated picture plays under a pointer that rests on it for 280 ms, one at a time and without a sound, as on a card of the grid (`packages/app/src/boards/underPointer.ts`). Nothing is loaded before that. It plays on while the board is zoomed or moved for as long as it stays under the pointer, and ends as it is dragged or something comes over it. Seen smaller than 48 px on its shorter side, and under Reduce Motion, it stays still.

### 5d. A board that is presented

Everything of Squurl's own goes: the bars, titles, rings, marks, toasts, and after a moment the pointer and the window's own buttons (`packages/canvas/src/present.ts`, `packages/app/src/boards/BoardShow.tsx`).

- **The frame is the room.** It fits the window edge to edge, and a mat in its own color (`--surface-raised`) closes over all around it, so that it has no edge, whatever the window's shape. What hangs over its edge runs on over the mat to the window's, like a bleed: a picture, words, and a video that plays. What of a neighbor reaches into it is left out.
- **What lies on no frame** of a board that has some is for whoever made it: a note to oneself, a picture left over, an arrow from one frame to the next. It fades as presenting begins, is not seen on the way either, and is back at the end. The same goes for the board's movie, which somebody can pause.
- **A very long frame is gone along** (`packages/canvas/src/along.ts`). First it is seen whole, so that one knows what it is, then its pictures, a few at a time: from the left to the right, or in a tall one from the top down.
  - *Which frames:* one side is three times the other or more, and shown whole it fills half of the window or less. Both, because the longest shapes people make by habit, a phone's screen (2.2 to 1) and a wide film's (2.4 to 1), are one picture; and because a wide frame in a wide window is large enough as it is. Every other frame is shown whole and no more.
  - *A step* holds whole columns (in a tall frame, rows) and shows nothing of the others, so no picture is cut at the window's edge. A caption stays with its picture; a heading over several of them runs on. All steps are of one size, at least twice as large as in the whole, as large as the frame's other side lets them be or up to a fifth smaller where more fits in that way. A picture much longer than the rest is seen from as far as it needs.
  - *Where no column can be told from the next* the steps overlap, so that each picture is whole in one of them. Only a picture longer than half the frame is shown in pieces.
  - *The way* from step to step is level and straight, the mat closed all the while. From the next frame, back leads to the last step.
  - *The count* is of frames. A screen reader also hears "part 2 of 6".
- **The way** from one to the next is a hand's over a table: it lifts, the further the higher, crosses and comes down (`flight.ts`), 500 to 1500 ms. The mat opens over the first 30% of it and closes over the last 45%. A step taken on the way turns it within 320 ms, without a stop.
- **Without frames** the whole board shows first, then its pictures on the board's own ground: a tenth of the window free around each, never larger than its file, with the corners of a card.
- **The bar** is one capsule at the foot (Previous, "3 of 6", Next, Stop Presenting), there while the pointer moves and gone after two seconds. A step past an end brings it, and the camera leans 28 px and comes back: it never goes round.
- **A pick** is what filled the window as P was pressed: a frame, a step along a long one, a picture, or the whole board. A small sign in the bar's place says "Picked" or "Not picked" for a second, and the bar's own button stands in the accent while it is one. Nothing else says so.
- **The picks together** (`packages/app/src/boards/PicksTogether.tsx`) come after the last stop, and on the way out by Escape, so that none is lost by ending early. They stand in rows on the board's own ground, as they were shown and in the show's order, all whole and all in the window, 6% of its shorter side free around them; a very wide one gets a row that is less high, and none is larger than it was shown. Under them there is nothing: the bar, with Make a Board, stays four seconds and then only while the pointer moves. A press on one shows it again.
- **A board of them** has copies, side by side: a frame with all it holds, a step along a long one in a frame of its own, so that each is a page of the PDF. Nothing is stored before that press.
- **Reduce Motion:** a curtain in the ground's color falls and rises, 120 ms each way. Nothing travels, no video plays.

### 5e. What is lifted out of its picture

On a board (`packages/canvas/src/lifting.ts`), beside Crop, X, and in the menu; and in the open picture (`packages/app/src/lifted`), from the corner, X, and the palette.

```css
light   { stroke: #fff; width: 2.4px, with a tail of 30% of the way round; one round in 640 ms }
glow    { all of the edge at once, soft, as the light comes round: 420 ms }
picture { falls over backwards around the foot of the thing, with a hole where it stood, and lies there
          as it fades; 640 ms }
thing   { up 2.6% of its height and down again; 680 ms }
shadow  { filter: var(--sq-board-cutout-shadow); at the foot var(--sq-board-cutout-foot) }
```

- The thing never leaves its place: the light goes round it and closes, what was behind it lies down under it, and it stands there. The glow goes up and down with it. Its box closes around it. The ring and the handles are gone until it stands.
- Several things in one picture: the picture steps back behind them, the one under the pointer lights up, and a press lifts it. Shift chooses more. The bar has Lift All, and Cancel as Escape.
- On a light ground it casts a shadow, close under it and wide. On the dark ground a shadow would not be seen: it stands in a small pool of light, with the shadow in that.
- What is clear is not there: a press beside the thing takes what lies behind it, and words over it read that ground for their ink.
- Put Back gives it the picture around it again, at the size and with the crop it had. The picture comes back around the thing, which stands still.
- In the open picture the rest steps back to a tenth, and the thing can be dragged into another app or copied: a PNG as sharp as the picture, with a clear ground.
- Nothing to lift is one line, "Nothing in this picture stands out enough to lift", and nothing changes.
- With Reduce Motion there is no light and no fall: a plain fade.

### The color strip

In By Color the grid's own scroll bar stands in for the system's (`packages/app/src/shell/ColorStrip.tsx`), in the 16 px beside the cards.

- **At rest** nothing shows. While the page scrolls there is the handle alone, 8 px wide, in the color of its place; it goes 900 ms after the last move.
- **With the pointer at the edge** the whole order stands there as a ribbon, 6 px wide, the handle grows to 12 px, and one word says the color under the pointer ("Blue"). A press goes there, a drag goes on from it, and an arrow key goes to the next color.
- **Where the system always shows its bars** the handle stays, on a quiet track, in the room they take. The ribbon still waits for the pointer.
- **Its colors** are those the pictures are ordered by, read from at most 200 palettes spread over the order. What has no palette has no color: the ribbon ends there and the handle is gray.
- **A page that does not scroll** has none.

### Everything at once

See Everything (`packages/app/src/wall`) is the grid from so far away that all of it is in the window. It lies in the grid's own room, 16 px from the sides and 64 under the window's top, and is exactly full to each edge.

- **By color**, at first. Color goes from left to right, pinks to violets, then browns to creams, then grays; in each step of color the light stands above the dark. Plain grays share one field at the end, since a white and a black side by side would stand there as slabs.
- **By likeness.** Every picture has its likes on all sides, and one kind passes into the next without a border. The core walks through them along a curve that fills the square (`packages/api/README.md`, "By likeness"); what has no picture stands in the last columns.
- **By time.** The years go from left to right, each beginning a column of its own with a little more room before it. A column is a stretch of days, and in it the light stands above the dark. The years' names stand over their columns in 12 px semibold, and the months' between them in the third text color where nearly all have room; where all of it is of a few weeks, the days'.
- **The switch** (Color, Likeness, Time) floats at the foot, 28 px up, in the glass of the bars. It is there while a hand moves and steps back 2.4 s after, so that nothing stands on the pictures; the keyboard always finds it. The order is kept for the next time. An order that takes over 200 ms to be ready breathes in its label.
- **From one order to another everything flies, as a flock turns** (`flight.ts`), in 1.25 s: those at the left leave first, all turn together on one current, draw in by a fifth and become smaller by two, and come down from the left while the last are still in the air. Neighbors leave together and neighbors land together, or it would be a shuffle. A second press halfway turns them where they are; leaving hurries them down. With less motion the new order shows in place of the old one in 120 ms.
- **What has no picture is type on a ground of its own** (`words.ts`): a note its first words in New York on one of five papers, a link the name of its site in white on a deep color, a file its kind on gray card. The type is as large as lets every word stand there. The grounds are the same in light and dark, as a picture's colors are; under 3 px the type is lines.
- **Nothing is cut that matters.** Every item keeps its shape; the columns are made to end at the foot by at most a tenth. An item more than three times as tall as it is wide, or as wide as it is tall, shows its top or its middle; a logo is whole there too.
- **Gaps go with size:** 16 px between large ones, 1 px at about 20, none under that, where a gap would only gray the whole. Corners go the same way.
- **Colors first.** Each stands there in its own color at once, and its picture comes over that in 240 ms. They come from where the pointer is outward, and from the middle where it is elsewhere; none while something flies. From about a thousand items on they are read many at a time from small copies the app keeps on this Mac (`SmallPictures.swift`), and only what is new is read from its preview.
- **In and out is one movement, not two pages.** The cards in the window fly to their places while the rest comes nearer behind them; their places keep their color until they are there. A pinch holds the movement at any point, and let go it goes on to the nearer end. With less motion one shows in place of the other in 120 ms.
- **Where the pointer or the keys are** an item under 96 px stands large over its own place, about 196 px, with its name in a line under it. Never on it: a picture full of words would shine through any glass.
- **A logo**, or anything else on a clear ground, stands whole on its tile with the room round it that it has on its card, however wide it is. Photographs and pages fill their places and are cut for it.
- **A search** leaves what it found and takes the rest back to a tenth. The arrows then go among the finds alone.
- **Its button**, columns of tiles as they stand there, is before View where a view holds more than the window shows. It belongs to the view: a search that finds three does not take it away. While everything is seen it has the ground of a chosen segment, and an edge with more contrast: who came by a pinch sees there that it is open, and how to leave.
- **Keep as Picture** is before that button only while everything is seen, and so are its lines in both View menus and in the palette. Where the toolbar has no room (the sidebar in the narrowest window), both buttons step aside, after the search has folded and before Add loses its word; the panel then stands under the toolbar's buttons. Its panel is the one a board has for its picture, with one size and nothing to choose: the picture itself, then Share, Copy and Save, and it can be dragged out. It is made for whoever looks at it: 4,096 pixels wide, about in the shape of the window, with a margin as wide as the gaps on all four sides. What has no picture (a note, a file) stays out of it and the others fill the room; where nothing has one it is not offered. What a search has not found is fallen back as it is in the window. It is drawn as the panel opens and given up as it closes. When something else stands there meanwhile, such as after one was hidden, it is drawn anew.

### Play

What the grid shows, one thing after another over the whole window (`packages/app/src/shell/play`), calm enough to be left running for an hour.

- **A picture is whole**, as large as the window lets it be with a margin of about a twentieth, and at most twice its own size. While it stands it drifts to the left, by less than half the margin. One over three times as tall as wide is a page: 62 percent of the window wide, it rests at its top, goes up at the pace somebody reads and rests at its foot. A note is type on the ground, a line or two as large as a title.
- **The ground** is the picture's own color, the one of its palette that is both much and vivid, taken back until it is only felt: OKLCH 0.165 light in the dark and 0.94 in the light, with a quarter of the color or less.
- **One gives way to the next as a breath.** The old one sinks back by 3.5 percent and is gone, the new one comes forward out of the ground, which has gone over to its color meanwhile; the two are hardly ever seen at once. 2.4 s at the calm pace, 0.8 s by hand. A plain cross-fade laid two pictures over each other at every change, and a slide drew the eye from across the room.
- **It begins and ends in the grid:** the first picture flies up from its card, the last one to its own.
- **Nothing else is there** until the pointer moves: the bar at the foot, which leaves two seconds after it rests, with the pointer itself and the window's own buttons.
- **With less motion** nothing drifts or travels, videos and animated pictures stand still, and one fades into the other in 0.32 s.

## 6. Inspector (Focus)

A label beside the picture, as a museum sets one: text on the bare ground, with no card and no rules.

```css
.inspector { position: absolute; right: 24px; top: 74px; width: var(--label-width); color: var(--text-primary); }
.inspector h1 { font: var(--type-label-title); }
.chip { height: 26px; border-radius: 13px; background: var(--fill-control); }
.offer { color: var(--text-secondary); }        /* "+ Collection", "+ Tag", "+ Note", "+ Detail" */
.strip { display: flex; height: 28px; }         /* each color as wide as its share, 16 px at the least */
.inspector .glass { opacity: 0; }               /* comes under the text only while a zoomed picture passes there */
```

In order: title, source, collections and tags in one row of chips, what can be added, the note, the details, the palette, More Like This as whole pictures in one line, the description, Text in Picture, and the facts at the foot.

- What an item does not have is not named.
- "+ Collection" and "+ Tag" turn their row into a field in the same place, and "+ Note" opens the note under it, so nothing above moves.
- What is long folds and opens in place: past 12 tags the first 10 and "n More", a note after ten lines, a picture's text after five. Both texts fade out.
- The text does not move when the glass comes.
- Command-I hides and shows it at any width, the picture glides to its new room, and the choice is remembered. Left alone, it steps aside under 832 px. Shown there, it still stands beside the picture, never over it.
- While it is hidden, one line under the picture gives its name and source, and recedes with the controls.
- Close and the Inspector's button share a capsule at the top right that never recedes.
- **Without a picture:** a note's words are set large on the ground. A link stands on a sheet in a page's shape (16 by 10), its site as large as one line lets it be and the path quiet under it, and a file on a sheet of paper (4 by 5) with its type large at the top. Each stands where its picture would and says only what the label does not. While a page is visited for its picture a light goes over its sheet, and the picture takes the sheet's place.

**Details** (the parts of a picture somebody pointed at, `packages/app/src/pointed`):

```css
.mark i { width: 12px; height: 12px; border: 1.5px; border-radius: 3px; }  /* a corner, 4 px outside the part; 18 px in the hand */
.crop { width: 72px; height: 40px to 72px; border-radius: 6px; }           /* as its part is shaped, never less than all of it */
.row { padding: 6px; border-radius: 10px; }                                /* fill-control under the pointer, fill-current once there */
```

- At rest the picture is alone. The list has no heading: a crop of each part, and its words in the note's type. Past 5 it shows 4 and "Show All · 50 details".
- With the pointer on the picture each part has four thin corners, each in the light or the dark ink by what lies under it, at 0.72. The one under the pointer is at full strength, and its row lights up. Past 12, the six nearest to the pointer at most. They recede with the controls.
- Where no row says its words, because the label is hidden or the list folded, they stand under the part as a tooltip.
- A press on a crop or inside the corners takes the picture there, until the part has about half of the room: a picture never past 200%, where its pixels become squares, an SVG or a page of a PDF nearer, as they are drawn anew. The same press or Escape goes back to the view before. The corners travel with the picture on its own spring and keep their size, and it can be turned round at any point of the way. With Reduce Motion it is there at once.
- "+ Detail", D and Add Detail in the palette ask for a frame. The row of offers says what to do, with Cancel, or the line under the picture where the label is hidden. A frame in the hand has a hairline between its corners, and then a field for its words under it, or over it at the picture's foot. Return and a press elsewhere keep it, Escape drops it.
- On a video a detail is of the frame it stands on. "+ Detail" stops one that plays; its bar goes while a frame is drawn, and comma and period still look for the right one. The row has the moment where another has its crop. The corners are there while that frame is, and a press on the moment goes to exactly it.
- Nobody's words are thrown away. One that has no room for another says so before there is a frame ("This picture has 50 details, the most it can hold"). What is not taken stays in its field or its row with the reason under it, in the caption's type, and is there again when the picture was left meanwhile.
- Only a removed one has a toast. "…" on a row lies over the end of its words, which fade under it, under the pointer and for the keys.
- A card found by the words of a detail quotes them, after a sign of four corners.

**Description** (what a picture shows, in a sentence or two, `InspectorDescription.tsx`):

- It has a heading and stands above Text in Picture, in the same quiet type: it is for finding and for hearing, and says what can be seen. Under it, in the caption's type, who wrote it and when, after the agents' mark if it was one: "By Claude Code, 2 days ago", "By you, today". Of an earlier picture: "The picture has changed since".
- There is no offer for it among the others, since a person's own words have the note. "Write Description" is in the palette.
- A press on the words makes them a field in their place, and what is saved is the person's own. Return and a press elsewhere keep it, Escape puts it back. "…" has Edit, Copy and Remove Description; a removal has a toast with Undo.
- Opened from a search, the words that were found are in full ink.
- In the grid nothing of it shows at rest. A card found by its description alone says so under the pointer and on focus, in the place of its source: the agents' mark, or the sign of a quote for your own, and the words around the found one, without quotation marks.
- A picture or a video without a title of its own is heard as "Picture: " or "Video: " and its description, to the end of a word within 120 characters, and the rest after the site. On the screen it keeps its name.
- An agent's words end with whose they are, in the grid, on a board and in the open view: "Picture: A round paper lantern, described by Claude Code". Your own words say nothing of the kind.

**The lens** (a color picked from the picture): 11 by 11 of the picture's own pixels, 9 px each, in a ring of the color in the middle, and the value over it in a glass capsule.

- The picture is clean at rest. The lens is there while Option is held over it, or from "Pick a Color" until Escape, and the only word of it is a hint under the palette's strip.
- It stands 16 px over the pointer. Where the window ends above it, the whole of it turns under the pointer, the lens still the nearer one. At the sides it moves inward, and it never leaves the window.
- What is clear in a picture reads "Transparent" and copies nothing.

**Opening Focus:** the card itself scales to the stage in `--dur-focus-open` with `--ease-travel` (shared-element transition), and the label's lines set themselves as it lands. Closing runs in reverse.

**Dragged out.** While the opened picture fits the window a drag takes it along, as it does a card, and past the window's edge the Mac carries it on under its title. Its place stays, faded to 0.35. One larger than the window is moved by a drag, and with Command held it is taken along. Escape puts it back. Nothing in the window takes it.

### 6a. What plays in the focused view

One capsule at the picture's foot, 40 px high: play, the time, the track, the length, the sound. An animated picture has a round button instead. At rest nothing else, and after two seconds not even that.
- **It opens upward** by one line of 36 px, with the pointer resting on it (90 ms), with keyboard focus in it, or while a frame is stood on or it plays slowly. The line that was there does not move, so nothing slides away under the pointer. The new one has a frame back, its number, a frame on, Keep Frame while the video stands, and at the right the three speeds, which end where the sound button ends. An animated picture's button opens to the same bar, at most 320 px.
- **The number** has the room its last frame's takes, in figures of one width: nothing beside it moves while frames go by. Under 380 px Keep Frame is its icon, and under 316 the number stands without its word.
- **It never stands over what is looked at.** The keys that look closely (comma, period, S, F) do not bring the controls, and a frame that was stepped to does not hold them. While they are away a small sign in the same corner says the frame or the speed, for two seconds or as long as the key is held.
- **A stretch** has two ends on the track, 4 by 16 px, and the track outside them is faint. Until it is set, two lower, fainter ones stand at the track's ends, and only in the open bar. They are held by 14 px, outward, so that the track beside them stays the track's. One a few pixels long has its ends 10 px apart and no knob.
- **Marks for the frames** come from 6 px a frame.
- **Reduce Motion:** the bar opens at once. The video plays, because somebody asked.

## 7. Command palette

```css
.scrim { position: absolute; inset: 0; background: var(--scrim);
         transition: opacity var(--dur-palette-in) var(--ease-standard); }
.palette { position: absolute; top: var(--toolbar-top); width: var(--palette-width);
           left: calc(/* center of the search capsule */ 50% - var(--palette-width) / 2);
           border-radius: var(--radius-float); background: var(--glass-overlay-tint);
           -webkit-backdrop-filter: var(--blur-overlay); backdrop-filter: var(--blur-overlay);
           box-shadow: var(--overlay-shadow);
           transform-origin: 50% 0; transform: scale(var(--scale-palette-from)); opacity: 0;
           transition: transform var(--dur-palette-out) var(--ease-travel), opacity var(--dur-palette-out) var(--ease-travel); }
.palette.is-open { transform: none; opacity: 1; transition-duration: var(--dur-palette-in); }
.palette input { height: 60px; font: var(--type-palette-input); caret-color: var(--accent); }
.palette .group { padding: 12px 12px 4px; font: var(--type-label); color: var(--text-secondary); }
.palette .option { height: 48px; padding: 0 12px; gap: 12px; border-radius: 12px; }
.palette .option[aria-selected="true"] { background: var(--fill-current); } /* neutral highlight */
.palette .option .thumb { width: 36px; height: 36px; border-radius: 7px; }
.palette .footer { height: 40px; border-top: 0.5px solid var(--line-divider); font: var(--type-caption); color: var(--text-secondary); }
/* Inside the palette and popover, secondary text is --text-secondary (5C5C60 light), never tertiary:
   the overlay can sit above a black tile. */
```

The palette replaces the search capsule. It grows from the capsule's position, so the capsule is hidden while the palette is open. The scrim is an 8% neutral dim, so the library keeps its true color. The overlay is 97% opaque at saturate 140%, so it reads as solid over any picture. Popovers that hold text use the same opaque overlay, never the 72% capsule tint.

## 8. Popover (search by color)

```css
.popover { position: absolute; top: calc(100% + 8px); left: 0; width: var(--search-width); padding: 16px;
           display: flex; flex-direction: column; gap: var(--space-3);
           border-radius: var(--radius-float); background: var(--glass-overlay-tint);
           -webkit-backdrop-filter: var(--blur-overlay); backdrop-filter: var(--blur-overlay);
           box-shadow: var(--overlay-shadow);
           transform-origin: 50% 0; transform: scale(var(--scale-palette-from)); opacity: 0;
           transition: transform var(--dur-palette-out) var(--ease-travel), opacity var(--dur-palette-out) var(--ease-travel); }
.popover.is-open { transform: none; opacity: 1; transition-duration: var(--dur-palette-in); }
.popover .swatch-button { padding: 2px; border-radius: 16px; }
.popover .swatch-button span { width: 24px; height: 24px; border-radius: 12px; box-shadow: inset 0 0 0 0.5px var(--line-divider); }
.popover .swatch-button[aria-pressed="true"] { box-shadow: inset 0 0 0 2px var(--accent); } /* chosen color = selection */
.popover .recent { height: 28px; padding: 0 12px; border-radius: 14px; background: var(--fill-control); font: var(--type-caption); }
```

It opens under the focused search capsule. A chosen color becomes a chip inside the field (swatch, name and a remove button). The name is the nearest color word, "Green", and the six digits are in its tooltip; digits that were typed stay the chip's text.

## 9. Switch

```css
.switch { position: relative; width: 46px; height: 28px; border-radius: 14px; background: var(--switch-off);
          transition: background-color var(--dur-crossfade) var(--ease-standard); }
.switch::after { content: ""; position: absolute; top: 2px; left: 2px; width: 24px; height: 24px; border-radius: 12px;
                 background: #FFFFFF; box-shadow: 0 1px 3px rgba(0,0,0,.25), 0 0 0 .5px rgba(0,0,0,.06);
                 transition: transform var(--dur-crossfade) var(--ease-travel); }
.switch[aria-checked="true"] { background: var(--accent); }
.switch[aria-checked="true"]::after { transform: translateX(18px); }
```

Use a switch only for a true on/off with consequence (for example Allow agents). Graded choices use a segmented control and fixed rules use plain text, so Ember stays rare.

## 10. Buttons and segmented control

```css
.button-ink { height: var(--control-md); padding: 0 14px 0 11px; border-radius: var(--radius-capsule);
              background: var(--button-ink); color: var(--button-ink-text); font-weight: var(--weight-medium);
              box-shadow: var(--button-ink-shadow); }            /* "Add" and "New collection": one per screen */
.button-neutral { height: 28px; padding: 0 12px; border-radius: 14px; background: var(--fill-control);
                  font: 500 12px/16px var(--font-ui); color: var(--text-primary); }
.button-outline { /* .button-neutral */ background: transparent; box-shadow: inset 0 0 0 0.5px var(--line-outline); }
.button-glass { /* .glass at --control-lg (40 px) */ height: var(--control-lg); padding: 0 16px 0 12px; }
.button-glass:hover { background-image: linear-gradient(var(--fill-control-on-glass), var(--fill-control-on-glass)); } /* fill laid over the tint */
.button-ink:hover { background: var(--button-ink-hover); }
.button-ink:active { background: var(--button-ink-press); transform: scale(var(--press-scale)); }
.button-neutral:hover { background: var(--line-divider); }
.button-neutral:active { transform: scale(var(--press-scale)); }
:is(button, a)[aria-disabled="true"], button:disabled { opacity: var(--opacity-disabled); pointer-events: none; }

.segmented { display: flex; gap: 2px; padding: 2px; border-radius: var(--radius-row); background: var(--fill-control); }
.segmented button { height: 24px; padding: 0 10px; border-radius: var(--radius-key); font: 500 12px/16px var(--font-ui);
                    color: var(--ref-grey-700); }
.segmented button[aria-pressed="true"] { background: var(--fill-segment-on); color: var(--text-primary);
                    box-shadow: var(--segment-on-shadow); }
.segmented button:not([aria-pressed="true"]):hover { color: var(--text-primary); }
[data-scheme="dark"] .segmented button { color: var(--text-primary); }
```

No button is ever filled with Ember.

Every page of Settings has one inset: a heading begins at the page's edge, what is in a card 16 px from the card's, and words beside a small sign (16 to 20 px) at 44. A row with a 32 px tile has both its lines beside it, whatever the tile stands for. In a card under 480 px two controls stand under the words. A session of the activity is drawn one way, on the Agents page, which shows the last, and on Activity: the app with its time under it, a change with its note under it.

## 11. Focus ring and agent states

**One ring, everywhere.** It lies outside the control: 1 px of `--focus-gap`, then 2 px of `--focus-line`, one of them light and the other dark, over 9:1 apart. So it holds on Ember (a switch that is on), on a picture and on glass, and no place needs a ring of its own. Anything that clips needs 3 px of room.

**Reach.** Whatever is pressed takes the pointer in at least 24 by 24 px. A mark drawn smaller gets the class `sq-reach`, which widens where it is pressed and draws nothing.

```css
:focus-visible { outline: none; box-shadow: var(--focus-ring); }   /* on capsules, keep the glass lift: var(--focus-ring), var(--glass-lift) */
textarea:focus-visible, input:focus-visible { caret-color: var(--accent); }

.agent-capsule { height: var(--control-lg); padding: 0 4px 0 12px; gap: var(--space-2);
                 box-shadow: var(--glass-specular), var(--agent-capsule-edge), var(--glass-lift); } /* .glass; icon = --accent */
.agent-cursor  { fill: var(--accent); transition: transform var(--dur-agent-move) var(--ease-travel); }
.agent-tag     { height: 22px; padding: 0 8px 0 6px; border-radius: 11px; background: var(--ref-grey-900);
                 color: #FFFFFF; font: 600 12px/22px var(--font-ui); }   /* name tag stays ink */
.agent-dot     { width: 6px; height: 6px; border-radius: 3px; background: var(--accent); }
```

The agent cursor travels on a curve so the user can follow it, and it stops the moment the agent stops. The status capsule crossfades in over `--dur-crossfade`. Nothing loops or pulses.

## 12. How a picture loads

A card is drawn first in its picture's own color, or on its tile (§4), at its final size, since the proportions are stored when the item is saved. The picture then fades in over the color while a 16 px blur clears, in 240 ms. So the grid never reflows while pictures arrive. Under Reduce Motion it is a short fade.

**Many at once** (a folder that comes in; six new cards in view or more) come down the grid as one wave, 420 ms from the first row to the last: each lies whole over what stood there, with a rise of 28 px in 320 ms, like a print laid on a table. What it covers goes only then, so two pictures never show through each other and the ground is never bare. The first pictures of a folder wait for their previews, at most 1.5 s. Nothing in view moves after that. Under Reduce Motion they fade in where they are.

**What comes in by itself above a view that is scrolled waits** (a folder, the browser, an agent, a watched folder, the iPhone): one more card there sends the others to other columns. The top of the grid, Select All, the keys on their way up, and a save that is to be shown let it in; another page, order or search shows everything. What a person adds by hand shows at once.

## 13. Not used

## 14. Smaller parts

- **Key cap** (in lists and footers): 20 px high, radius 6, `--fill-control-on-glass`, 11 px medium, `--text-on-glass`. Inside the search capsule the hint is the 24 px pill from §2.
- **Tag:** remove button 16 px; a tag that leads with a swatch gets 6 px left padding, and one that leads with a picture 4 px.
- **Menu:** overlay surface, radius 14, 30 px rows that match the rail rows, highlighted row `--fill-current`. One taller than the window scrolls, and its rows fade out over 20 px where they go on, as the sidebar's list does; the glass stands whole.
- **Tooltip:** overlay surface, radius 8, caption type, `--dur-tooltip-delay`; no delay when moving from one tooltip to the next.
- **Dialog:** overlay surface, 420 px wide, the palette's motion, with `--scrim` behind it.
- **Sheet:** the inspector recipe as a modal panel. It is modal, so it also gets `--scrim`.
- **Toast:** one glass capsule at bottom center with the selection bar's motion, `--toast-timeout`. It pauses while hovered and sits 8 px above the selection bar when the bar is open, and above a video's bar where the two would meet; it goes back down as that bar recedes, which waits while the pointer is on the toast. A double click on it counts once, also when another toast comes in its place. After an Undo the offers of earlier changes do not come back; Command Z goes on to them.
- **Selected and focused card:** the selection ring with the focus ring outside it: `box-shadow: var(--selection-ring), var(--focus-ring)`.

### 14a. Folders on their way in

`packages/app/src/moves`: the panel that asks, and the line meanwhile.

- **The panel** is the ordinary dialog. In ink: how many, in how many folders, how large. In gray: what becomes of them. Small under it: what stays out, in one sentence. When nothing can come in, the title says so and there is OK.
- **For an Eagle library** it says two things more, small and under what stays out: what Squurl has no place for, and, when there are stars, a box that keeps them as tags. The box is 16 px with a corner of 4.5, unticked, Ember when it is ticked; its words are part of it. Ticking it takes the stars out of the sentence above, and nothing moves. Return on it is Bring In.
- **The line** is one glass capsule, 40 px high, in the toast's place about the middle of the page: a 16 px ring in ink, the words, the figures in gray, and one thing to do. Figures keep the room of the widest, so it does not twitch. A second row holds what is said in passing and the two groups that can be seen by name.
- **From one state to the next** it goes from size to size (`--dur-bar-in`) while the new words fade in.
- **It stands over** the selection's bar and under a toast. Under an open board, a picture shown large, Sort and Rediscover it waits, and its time does not run.
- **It goes by itself** after ten seconds, but not under the pointer or the focus, and not when something went wrong. It comes back once, when nine in ten of the pictures have their colors.
- **VoiceOver** hears each state once, never a figure on the way.
- **Get Picture has the same line** (`packages/app/src/links`) for what is asked for on the cards. It stands over a line of folders. Its two groups are the pages that offer no picture and those that could not be read, with the reason beside each name.
- **A link that is open** says for itself how its visit goes: Get Picture beside Open Link turns into Stop, and the line under them has its place from the start, so nothing moves.

## 15. Pairing panel

Shown when an agent app or the command line asks to connect. One request at a time, over Settings if it is open. The person answers in Squurl, never in the app that asks.

- **The panel** is 460 px wide, 150 px from the top of the window, on the overlay surface with the scrim behind it. It moves as the palette does (§7).
- **Header:** the app's tile (44 px, radius 11), its name in the title style ("Claude Desktop wants to connect") and how it reaches Squurl.
- **Access:** three rows of a radio group, 56 px high, on a raised surface. Read: "See items, collections, tags and boards". Add: "Also save new items to your Inbox". Organize: "Also tag, file, describe, arrange boards and move to Trash". Read is chosen at first. The chosen row's radio is an Ember ring with a white center.
- **Actions:** Don’t Allow, neutral, and Allow, ink.
- **It cannot be answered by accident.** Focus starts on the chosen row, never on Allow. Return and Space allow only from the Allow button itself. For the first half second neither button takes input, so typing meant for something else does nothing. Escape closes the panel without an answer, and the request stays in Settings › Agents.

### 15a. The file that is asking

An app chooses its own name, so the panel also shows which file on the Mac is asking. It is quiet detail: no Ember, no warning icon, no language of fear.

- Two lines under the header, 58 px in, so they line up with the title. First the path, in the monospaced face at 12/16. Then "Apps choose their own names. This is the file asking."
- A program inside an app shows the app (`/Applications/Claude.app`). With no usable path the line reads "Unknown file".
- A path that does not fit is cut in the middle, so the last part, the name of the app or the tool, always shows. The whole path is its tooltip and what a screen reader says.
- When a paired app already has a name that reads the same, one more line says so and suggests Don’t Allow.

## 16. The start

What an empty library shows (`Start.tsx`, `useStart.tsx`, `start.css`): the S at 40 px, "Start your library" in the display type, one line, two ways in (a folder, where the host has a picker for one, and the browser), and Add where the toolbar has it. The sidebar and the rest of the toolbar are away, unless the sidebar has something to show: a collection, anything in the Trash or Hidden, or its note about where the app runs from.

The first pictures of the sample library stand at the window's foot, from 57.5% of its height down (60% under 896 px), in the columns the grid would give them. They are asked for after the first frame and rise together once they can be drawn. "Try the Sample Library" is the one glass button over them.

While a panel stands over the page (a question, an app that asks to connect, the palette) the words and the button make way in 160 ms and the pictures stay. They come back in as long, from 120 ms after it has gone. When folders come in after it, they stay away, except for someone on the keyboard, who sees what has the focus.

The grid is already in its place behind the start, hidden. What comes next is laid out and decoded there, and then the start goes in one step, so nothing is measured or moved twice:

- **The samples:** the pictures travel from where they stood to their places, 260/32 spring, as the words fade (120 ms) and the sidebar and toolbar arrive (from 140 ms).
- **The very first save:** it stands large where the words were, or at the pointer that dropped it, for about 400 ms, while the samples go back down. Then it takes the grid's first place and the window arrives round it, about a second in all. A key, a press, a scroll or another save puts everything in its place at once. It is drawn from its own file until its thumbnail is made (`useOwnFiles.ts`).
- **Whole folders:** their first pictures rise from under the window's foot as the samples go down (190/27 spring, from 180 ms), and are in their places about a second after the press.
- **A save into a library that was emptied:** the same without the pause.
- **Reduce Motion:** the start fades and what follows is in its place.
