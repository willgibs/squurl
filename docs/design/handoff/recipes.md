# Squurl C1 "Quiet glass": component recipes

Every recipe uses `tokens.css`. Values are the ones on the canvas boards. Two rules hold everywhere:

- **Ember is state only.** It is allowed on: a selected item, keyboard focus, a switch that is on, an agent that is working. Nothing else, ever. Buttons are ink or neutral.
- **Text on glass is `--text-on-glass` or `--text-on-glass-muted`.** Never secondary or tertiary grey, because glass can sit over any colour (see README for the worst-case ratios).

Motion uses two curves: `--ease-standard` for small reveals and `--ease-travel` for anything that moves position. Under Reduce Motion, `tokens.css` turns every duration into `--dur-reduced` (120 ms) and every movement into an opacity crossfade. Content (the saved images) never animates its colour, crop or position on hover.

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

The agent button in the actions capsule shows the 16 px pixel acorn. When idle it uses `--agent-idle-nut` and `--agent-idle-cap` (light 3A3A3C / 8E8E93, dark E5E5E7 / C7C7CC). While an agent works it becomes the agent capsule (§11).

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
.rail-row .mosaic { width: 14px; height: 14px; border-radius: var(--radius-mosaic);
                    display: grid; grid-template-columns: 1fr 1fr; overflow: hidden;
                    box-shadow: 0 0 0 0.5px var(--line-divider); }
```

Only Inbox shows a count at rest. 11 px is allowed only for section labels, key caps and the board size readout; reading text is 12 px or larger. The current row is neutral, never Ember.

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

Order: count, Clear, divider, Add to collection, Add to board, Tag, divider, then icon-only Export, Hide, Move to Trash. It rises 12 px when the first item is selected and drops straight down when the selection clears.

## 6. Inspector panel (Focus)

```css
.inspector { position: absolute; right: 12px; top: 12px; bottom: 12px; width: var(--inspector-width);
             padding: 20px 20px 0; border-radius: var(--radius-float); overflow: auto; /* .glass */ }
.inspector h1 { font: var(--type-title); letter-spacing: var(--type-title-tracking); }
.inspector section { display: flex; flex-direction: column; gap: var(--space-2); padding: 14px 0;
                     border-top: 0.5px solid var(--line-divider); }
.inspector h2 { font: var(--type-label); color: var(--text-secondary); }
.swatch { height: 40px; border-radius: var(--radius-row); box-shadow: inset 0 0 0 0.5px var(--line-divider); }
.swatch + .hex { font: var(--type-caption); font-variant-numeric: var(--numeric); }
.tag { height: 24px; padding: 0 10px; border-radius: 12px; background: var(--fill-control); font: var(--type-caption); }
.similar { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); gap: 8px; }
.similar a { min-width: 0; border-radius: var(--radius-row); overflow: hidden; }
.similar img { width: 100%; height: 64px; object-fit: contain; } /* whole composition; the link's background is the image's dominant colour */
```

**Opening Focus:** the card itself scales to the stage in `--dur-focus-open` with `--ease-travel` (shared-element transition). The inspector slides 16 px in from the right and fades over the same duration. Closing runs in reverse.

## 7. Command palette

```css
.scrim { position: absolute; inset: 0; background: var(--scrim);
         transition: opacity var(--dur-palette-in) var(--ease-standard); }
.palette { position: absolute; top: var(--toolbar-top); width: var(--palette-width);
           left: calc(/* centre of the search capsule */ 50% - var(--palette-width) / 2);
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
   the overlay can sit above a black tile, where tertiary drops to 3.8:1. */
```

The palette replaces the search capsule. It grows from the capsule's position, so the capsule is hidden while the palette is open. The scrim is an 8% neutral dim, so the library keeps its true colour. The overlay is 94% opaque at saturate 140%, so it reads as clean glass rather than a milky blur. Popovers that hold text use the same opaque overlay, never the 72% capsule tint.

## 8. Popover (search by colour)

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
.popover .swatch-button[aria-pressed="true"] { box-shadow: inset 0 0 0 2px var(--accent); } /* chosen colour = selection */
.popover .recent { height: 28px; padding: 0 12px; border-radius: 14px; background: var(--fill-control); font: var(--type-caption); }
```

It opens under the focused search capsule. A chosen colour becomes a token inside the field (swatch, name and a remove button).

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

## 11. Focus ring and agent states

```css
:focus-visible { outline: none; box-shadow: var(--focus-ring); }   /* on capsules, keep the glass lift: var(--focus-ring), var(--glass-lift) */
textarea:focus-visible, input:focus-visible { caret-color: var(--accent); }

.agent-capsule { height: var(--control-lg); padding: 0 4px 0 12px; gap: var(--space-2);
                 box-shadow: var(--glass-specular), var(--agent-capsule-edge), var(--glass-lift); } /* .glass; acorn cap = --accent */
.agent-cursor  { fill: var(--accent); transition: transform var(--dur-agent-move) var(--ease-travel); }
.agent-tag     { height: 22px; padding: 0 8px 0 6px; border-radius: 11px; background: var(--ref-grey-900);
                 color: #FFFFFF; font: 600 12px/22px var(--font-ui); }   /* name tag stays ink */
.agent-dot     { width: 6px; height: 6px; border-radius: 3px; background: var(--accent); }
```

The agent cursor travels on a curve so the user can follow it, and it stops the moment the agent stops. The status capsule crossfades in over `--dur-crossfade`. Nothing loops or pulses.

## 12. Blur-up image load

```css
.card .placeholder { position: absolute; inset: 0; background: var(--dominant-colour); }
.card .preview     { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover;
                     filter: blur(16px); transform: scale(1.08); }        /* 32 px thumbnail, scaled up */
.card .full        { opacity: 0; transition: opacity 240ms var(--ease-standard); }
.card .full.is-loaded { opacity: 1; }
@media (prefers-reduced-motion: reduce) { .card .full { transition-duration: var(--dur-reduced); } }
```

The card keeps its final size from the first frame (the aspect ratio is stored at save time), so the grid never reflows while images load. The blur radius and the 240 ms fade are placeholders (see README).

## 13. Board canvas

```css
.board { background-color: var(--ground);
         background-image: radial-gradient(circle at 1px 1px, var(--board-grid-dot) 1px, transparent 1.25px);
         background-size: 24px 24px; }
.board .object { border-radius: var(--radius-card); box-shadow: var(--board-object-shadow); }
.board .frame  { border-radius: var(--radius-cover); background: var(--surface-raised); box-shadow: var(--panel-shadow); }
.board .frame-label { font: 600 12px/16px var(--font-ui); color: var(--text-secondary); }
.board .selected { box-shadow: inset 0 0 0 1.5px var(--accent); }  /* ring at inset -3px, plus 8 px square handles */
.board .handle { width: 8px; height: 8px; border-radius: 2px; background: #FFFFFF; box-shadow: inset 0 0 0 1.5px var(--accent); }
.board .size-label { height: 20px; border-radius: 10px; background: var(--ref-grey-900); color: #FFFFFF; font: 400 11px/20px var(--font-ui); }
```

The dot grid appears on boards only, never behind the library.

## 14. Derived components (confirmed after the first build)

- **Key cap** (in lists and footers): 20 px high, radius 6, `--fill-control-on-glass`, 11 px medium, `--text-on-glass`. Inside the search capsule the hint is the 24 px pill from §2.
- **Tag:** remove button 16 px; a tag that leads with a swatch or mosaic gets 6 px left padding.
- **Menu:** overlay surface, radius 14, 30 px rows that match the rail rows, highlighted row `--fill-current`.
- **Tooltip:** overlay surface, radius 8, caption type, `--dur-tooltip-delay`; no delay when moving from one tooltip to the next.
- **Dialog:** overlay surface, 420 px wide, the palette's motion, with `--scrim` behind it.
- **Sheet:** the inspector recipe as a modal panel. It is modal, so it also gets `--scrim`.
- **Toast:** one glass capsule at bottom centre with the selection bar's motion, `--toast-timeout`. It pauses while hovered and sits 8 px above the selection bar when the bar is open.
- **Selected and focused card:** the selection ring plus the focus halo outside it: `box-shadow: var(--selection-ring), 0 0 0 3px rgba(229,83,26,.20)` (dark `rgba(255,122,61,.22)`).

## 15. Pairing panel (option B, chosen by Will on 2026-11-13)

Source: board R4-Pairing, option B (light scheme). Shown when an agent app asks to connect. One per request; the person answers in Squurl.

**Values introduced here** (no existing token): panel width 460 px, top offset 150 px, header gap 14 px, app tile 44 px with radius 11, radio 18 px, unselected radio edge `rgba(0,0,0,0.28)`, footer line height 18 px, secondary button height 32 px.

```css
.pairing-scrim { position: absolute; inset: 0; background: var(--scrim); }        /* whole window */
.pairing { position: absolute; top: 150px; left: calc(50% - 230px); width: 460px; /* centred in the window */
  box-sizing: border-box; padding: var(--space-6); border-radius: var(--radius-float);
  display: flex; flex-direction: column; gap: var(--space-4);
  background: var(--glass-overlay-tint);
  -webkit-backdrop-filter: var(--blur-overlay); backdrop-filter: var(--blur-overlay);
  box-shadow: var(--overlay-shadow); color: var(--text-primary); }

/* Header */
.pairing-head { display: flex; align-items: center; gap: 14px; }
.pairing-tile { width: 44px; height: 44px; border-radius: 11px; flex-shrink: 0; } /* the app's own icon; the board draws a letter placeholder, 20 px / 600 white on #2B2B2E */
.pairing-title { font: var(--type-title); letter-spacing: var(--type-title-tracking); }   /* “Claude Desktop wants to connect” */
.pairing-sub   { font: var(--type-ui); color: var(--text-secondary); margin-top: 4px; }  /* “Through Squurl’s built-in MCP server, on this Mac” */

/* Access levels: a radiogroup */
.pairing-levels { display: flex; flex-direction: column; border-radius: var(--radius-group);
                  background: var(--surface-raised); box-shadow: var(--panel-shadow); }
.pairing-level { display: flex; align-items: center; gap: var(--space-3); min-height: 56px; padding: 0 var(--space-4);
                 text-align: left; }
.pairing-level + .pairing-level { box-shadow: inset 0 0.5px 0 var(--line-divider); }
.pairing-level .name { font: var(--type-ui); font-weight: var(--weight-semibold); }
.pairing-level .desc { font: var(--type-caption); color: var(--text-secondary); margin-top: 2px; }
.pairing-radio { width: 18px; height: 18px; border-radius: 9px; flex-shrink: 0;
                 background: #FFFFFF; box-shadow: inset 0 0 0 1px rgba(0,0,0,0.28); }          /* unselected */
.pairing-level[aria-checked="true"] .pairing-radio { box-shadow: inset 0 0 0 5px var(--accent); } /* selected: Ember ring, white centre */

/* Footer and actions */
.pairing-note { font: 400 12px/18px var(--font-ui); color: var(--text-secondary); }
.pairing-actions { display: flex; justify-content: flex-end; gap: var(--space-2); }
.pairing-actions .secondary { height: 32px; padding: 0 16px; border-radius: var(--radius-capsule);
                              background: var(--fill-control); font: var(--type-ui); font-weight: var(--weight-medium); } /* Don’t Allow */
.pairing-actions .primary { height: 32px; padding: 0 18px; border-radius: var(--radius-capsule);
                            background: var(--button-ink); color: var(--button-ink-text); box-shadow: var(--button-ink-shadow);
                            font: var(--type-ui); font-weight: var(--weight-medium); }    /* Allow; hover and press as in §10 */
```

**Copy, exactly as drawn.** Read: “See saves, collections and boards”. Add: “Also save new items to your Inbox”. Organise: “Also tag, file, arrange and move to Trash”. The footer has two lines: “Everything an agent does is logged and can be undone.” and “You can change or revoke this any time in Settings › Agents.” Read is preselected.

**Motion.** The scrim fades in over `--dur-palette-in` with `--ease-standard`. The panel scales from `--scale-palette-from` and fades in over `--dur-palette-in` with `--ease-travel`. Out, both take `--dur-palette-out`. Under Reduce Motion, both are a `--dur-reduced` crossfade (from `tokens.css`).

**Dark scheme.** The surface, scrim, text, divider, accent and button values come from the dark tokens (the dark overlay tint is still a proposal). No dark version of this panel has been drawn.

**Not specified (do not guess; ask before building):**
- Hover on an access row. Not drawn.
- Keyboard focus on an access row. Not drawn. Standard radiogroup keys apply (arrow keys move the selection, Tab leaves the group); what the focus ring looks like on a row is undecided.
- The unselected radio in dark. Not drawn.
- Which button Return and Escape trigger.
- The scale origin for the panel; the palette scales from its top edge.
- Whether the 150 px top offset changes with window height.
- Behaviour when a second request arrives while one is open.
- The real app icon's size and masking inside the 44 px tile.

### 15a. Requesting program’s location (board R4-Pairing, “B2”, chosen by Will on 2026-11-13)

Part of the chosen pairing panel; build it with §15. The program asking chooses its own name, so B2 adds the file that is actually asking, as quiet supporting detail. It uses no Ember, no warning icon and no fear language.

**Placement.** A two-line block directly under the header. Its left edge lines up with the title: `margin-left: 58px` (tile 44 + gap 14). The header block (header row plus this block) uses an internal gap of 10 px; the panel's 16 px gap follows.

```css
.pairing-origin { display: flex; flex-direction: column; gap: 2px; margin-left: 58px; min-width: 0; }
.pairing-path { font: 400 12px/16px var(--font-mono); color: var(--text-primary);
                white-space: nowrap; overflow: hidden; }          /* truncation is done in code, see below */
.pairing-origin-note { font: var(--type-caption); color: var(--text-secondary); }
```

- **Path:** the executable’s full path as Squurl resolves it, for example `/Applications/Claude.app` or, for a command-line tool with no app bundle, `/usr/local/bin/squurl`. The full path goes in a tooltip and in the accessible name.
- **Truncation:** in the middle, never at the end, so the final component (the app or binary name) always shows in full. Keep the first two components and the last two, joined by `…`. Example: `/Users/you/Projects/…/Release/Claude.app`. Measure against the available width (354 px at the 460 px panel width).
- **Caption** (fixed copy): “Apps choose their own names. This is the file asking.”
- **Command-line requests:** the title uses the tool’s own name (“squurl wants to connect”), the subtitle reads “A command-line tool on this Mac”, and the tile shows the terminal glyph from the icon set on `#3A3A3C` in place of an app icon.
- **Dark:** same rules with the dark tokens. The unselected radio in dark is drawn here as `#2C2C2E` with an inset 1 px edge of `rgba(255,255,255,0.28)`.
- **New values in this addition:** 58 px indent, 10 px header-block gap, mono 12/16 path, `#3A3A3C` tile for command-line tools, and the dark radio above.
- **Decided at build (2026-11-13):** a program inside an app bundle shows the bundle (`/Applications/Claude.app`), the outermost one when bundles nest. With no path, “Unknown file” shows in the path’s place and the caption stays (wording for Will to confirm). The path is ordinary selectable text, with no copy button. When even the last part does not fit, its end is kept.
- **Not specified:** how the service resolves the path (signing identity, helper binaries).
