# Design principles

The standing brief for every interface decision. Set by Will at Checkpoint 1 (2026-11-13), when he chose direction C over the two 1-bit directions.

## In Will's words

> I think I actually prefer C's direction, where everything seems pretty polished and seamless and allows all of the content items/visuals to take the stage, rather than trying to fight for attention as the interface. With so much going on across the included content in the app, the interface should be supplementary with feature-rich minimalism rather than trying to instill its own opinionated branding into the experience. However, we still want that somewhat sophisticated and polished refinement, so we can showcase this as a beautiful portfolio project, not just a plain, basic frame around content. While C is directionally correct, there is still tons of room to improve.

## The principles

1. **Content takes the stage.** Saved items are the colour and the personality on screen. The interface never competes with them.
2. **Feature-rich minimalism.** Everything is there, and little of it is visible at rest. Controls appear where and when they are needed.
3. **Polished, not plain.** Sophistication comes from material, spacing, type and motion. It does not come from decoration or from branding inside the experience.
4. **American English.** The product's words, in the interface, the site, the extension, the command line and what agents read, are American English: organize, color, canceled, center.

## How the orchestrator reads them (to be confirmed from round 2 mockups)

These are interpretations, not Will's decisions. Each is shown in the round 2 boards for him to accept or overrule.

- **Neutral grounds.** Chrome has no colour cast, so references read true.
- **One accent, as state only.** It marks focus, selection and an active agent. Buttons are neutral.
- **Edge-to-edge content** under floating translucent controls.
- **Captions and actions on demand** (hover, selection, focus), never at rest.
- **The system font**, with tabular figures. No pixel numerals in the interface.
- **Brand as a light touch.** The solid S is the one signature: the app icon (where it is drawn in halftone dots), About, one first-run moment. It is never a control's icon: agents, like everything else in the interface, have a line icon from the same set. No dots, pixels or dither textures in the chrome (Will, 2026-12-18; `brand/kit/BRAND.md`).
- **Plain names in the interface:** Library, Collections, Boards, Inbox, Rediscover. Themed names are not used unless Will asks for them.

## What this replaces

Section 6 of `docs/plan.md` describes the earlier working assumption (direction A, with dithered fades, dither-in loading, a dither theme switch and pixel numerals). Those motifs are no longer part of the interface. The token architecture in that section still stands: three layers, switched on the root, and components never branch on direction.

## Round 2 decision (2026-11-13)

Will chose **C1 "Quiet glass"** over C2 "Gallery wall". C1 keeps a slim sidebar rail and runs the grid under floating glass capsules for mode, search and actions; detail appears on hover, and selection brings a floating action bar.

What came with that choice, shown on the boards and not overruled:

- Neutral grounds, with no colour cast.
- One warm accent, "Ember", used only for selection, keyboard focus, a switch that is on, and an agent that is working.
- The system font. Cards at 10 px radius, the window at 16 px, floating panels at 20 px.
- A working agent gets a visible named cursor on boards.

Still being polished before values are frozen: the light-mode glass (too faint over pale images), the command palette layering, and the agent settings page. Search by colour moves from C2 into C1. Tokens are frozen in `packages/tokens` from the designer's handoff after that polish.

## Pairing request (2026-11-13)

Will chose **B, the Squurl panel**, and then **B2**: the panel also shows the path of the file that is asking, with the caption "Apps choose their own names. This is the file asking."

## The Agents page, round 8 (2026-11-30)

Will chose from the round 8 boards: "Yes, let's go with your recommended B direction." (boards 1 and 3), "Yes, let's go with your recommended A direction." (boards 2, 4 and 5), and board 6 on the designer's recommendation ("I'm just going to blindly accept the rest").

- 1, pausing one app: **B**, "Pause <app>" in the row's menu; a paused row swaps its access control for Resume.
- 2, a revoked app: **A**, a neutral Remove on each revoked row, which asks first.
- 3, Copy setup: **B** (built: the Copy button in the Connect an app panel, pull request 85).
- 4, a name already in use, in the pairing panel: **A** (built by a later lane).
- 5, the paired-apps list can't be read: **A**, one panel in place of the lists, with Try again and a Reset that asks first.
- 6, the activity feed: **A**, with B behind "Show all" (built by a later lane).

## The site, round 6 (2026-11-13)

Will: "I think I like A's hero and end CTA with B's main body layout of headings left, content right, for a very smooth and pleasant presentation. Nice landing one-pager."

## The site, round 7: the combined one-pager (2026-11-13)

Approved by Will with "Yes, build it." Still open with him: light only or following the system appearance (both are built; the choice is one constant), and the footer credit.

## A link's address, round 9 (2026-11-30)

Will chose **A, one Link section**, and accepted the rest on the designer's recommendation ("I'm just going to blindly accept the rest"). For link and post items the Inspector's first section is labelled "Link": the link's own address, then a muted line "Found on <site>" (the host only, the page's title as its hover text) only when the page it was found on differs, then "Added <date>". A link saved on its own shows one address. Images, files and notes keep "Source". The address is shortened for display only: no scheme, no leading `www.`, no query and no `#` part, %-codes shown as letters, the host as stored (punycode stays punycode); past two lines the middle of the path becomes "…", keeping the site and the last segment; hover shows the whole address. The item menu gains "Open link", "Open page it was found on" (only when the two differ) and "Copy link address" at its top. Double-click and Return still open the focused view; the card is unchanged.

## The Inspector, round 10 (2026-11-30)

Decided by the orchestrator from the round 10 boards (R10-3) under the owner's delegation of 30 November; the inventions of the chosen option are accepted as drawn.

1. Order A, by use: Source or Link; Tags; Collections; Note; (Palette, later); Details.
2. Tags are edited in place: the + becomes a field in the row; typing lists matching tags with counts (those on the item left out); Return takes the highlighted one; "New tag “…”" makes one; × on hover or keyboard focus removes; Backspace in an empty field removes the last. Same matching and look-alike rule as the selection bar's picker.
3. Collections are edited in place: the + opens the list with "Find a collection" on top; the item's collections are ticked and choosing one again takes the item out; "New collection…" is the built dialog; × on hover or keyboard focus removes.
4. A note: "Add a note", edited in place, growing with its text, saved like the title (on leaving the field and on Cmd+Return; Escape puts the stored text back); a refused save keeps the text and says so.
5. The title wraps but stays one value: Return commits.
6. Details: Kind ("Image · PNG"), Size ("1600 × 2000 · 2.1 MB"; none for a link, whose dimensions are its preview's), Length for a video or animated item, Added (date and time in the person's locale and time zone), File (the name).
7. No Source section when the item has no source link: Details names the file.
8. The whole panel scrolls as one; the title row stays, with a hairline once scrolled; nothing scrolls inside a section; tags wrap, never "+12 more".
9. The Link section: the site in the URL parser's form (punycode for letters outside ASCII); every tooltip in it opens below the section; the address tooltip is 14 px below it and 320 px wide.

The Palette is built (1 December, after Note, before Details; a click copies "#F05A28" and says so for 1.5 s; a collection's color is a 3 px rounded square in the Inspector); "Show items of this color" waits for color search. "Show in Finder" waits for a reveal command.

"Text in image" is built (1 December, round 12 board 2, after Note, before Palette; the agents' icon on its tags too); the app's own tags wait.

## The extension's popup, round 12 (2026-11-30)

Option A of board R12-3: the badge plus a popup on the icon, no toast on the page. The badge is ink `#161616` with white text: none at rest, "…" from three seconds into a slow save, the check for about two seconds, "!" until the next save or until the popup opens. The popup (320 px, the system font, light and dark from the browser) is a header "Squurl" with Connected, "Squurl is closed" or "Not connected", one state in the board's words, and a foot line. The saved thing shows as its name, site and kind, never its picture; only an image has a glyph. "Show in Squurl", the waiting count and "Open Squurl" wait for new helper messages and an app address scheme.

## The focused view, round 10 (2026-11-30)

Decided by the orchestrator from the round 10 boards (R10-1, R10-4) under Will's delegation of 30 November ("unless you truly want my insight, I don't want to be a blocker").

1. Next and previous: option A, no strip of neighbors. J, K and the arrow keys step through the view; a "12 of 248" capsule with ‹ › at the stage's top left; an arrow appears near the stage's left or right edge.
2. Zoom: the capsule "− Fit 100% +" at the stage's top right. Pinch, ⌘-scroll, ⌘+ and ⌘− zoom about the pointer; ⌘0 is Fit, ⌘1 is 100%; double-click toggles Fit and 100% at that point; a value in between shows as a readout placed in order that opens the zoom menu; two-finger scroll or a drag moves a zoomed picture. While the view is open these keys are its own.
3. Where am I: option A, a corner overview at the bottom left with a frame for the part in view; dragging the frame moves the view.
4. At 100% and above the picture runs edge to edge under the Inspector's glass (measured readable over a busy picture).
5. The controls recede: 2 s after the pointer stops they fade (240 ms); any move, key or zoom brings them back; never while focus or the pointer is in one or a menu is open; no fade with reduced motion.
6. Keys: Escape returns a zoomed picture to Fit, then closes; Space closes, except on a button or link reached by keyboard, which it presses; J/K from a zoomed item opens the next at its opening view; while zoomed in the arrows and Page Up/Down move the picture.
7. Tall, wide and tiny: taller than 3:1 opens at the width that fits (never above 100%) from its top, reading "Fit width"; wide opens at Fit; smaller than the stage opens at the largest whole-number zoom that fits, up to 800%, with sharp pixels and a hairline at the file's edge.

Video and animated items (board R10-2), decided the same way on 30 November:

8. Video: option A, one glass capsule inside the bottom of the video (play or pause, time, track, length, sound); it comes and goes with the other controls and stays while paused, hovered or holding focus.
9. A video opens playing with sound off, plays once and stops on its last frame (play starts it again); a loop repeats as its file says; leaving the view or the item stops playback and frees it.
10. Keys: P plays and pauses, M turns sound on and off, Shift-← and Shift-→ move 5 s; Space still closes, ← and → still step items.
11. The track grows 4 → 6 px on hover with the time at the pointer, a knob at the playhead and the loaded part lighter; m:ss, h:mm:ss from an hour; the sound button raises a vertical volume slider on hover or focus.
12. An animated picture gets one pause button and no track; paused, it shows the frame it stopped on.
13. Zoom: a video is shown at Fit and at 100%; the zoom capsule works on it as on a picture, nothing more is promised.
14. Reduced motion: a video does not start by itself, a loop opens paused, and the controls come and go without a fade.
15. A video that cannot be played keeps its poster and has no capsule (a message for it is not drawn yet).
16. The stage is opaque once the view has opened: nothing behind it shows through (1 December).
17. A menu, list or dialog opened inside the focused view keeps its keys; Escape closes it before the view (1 December).

## The library's views and order, round 11 (2026-11-30)

Board R11-2, the rail of option A, as the orchestrator chose it. The rail adds Unsorted (a box icon) after Inbox; Hidden and Trash are pinned to the rail's foot, and the list above them scrolls when collections are many. Unsorted says "Saves that are in no collection yet." under the toolbar, and "Everything is in a collection." when it is empty, in the built empty state's form. On 7 December Unsorted was folded into Inbox, which keeps the line.

The built Card size button becomes View: Order (Newest first, Oldest first, Most viewed), Show (All kinds, Images, GIFs, Videos, Links, Posts, Notes, Files; several at once, and the menu stays open while kinds are ticked) and Card size. The chosen kinds are one chip in the search capsule ("Videos, GIFs"), removed by its × or the capsule's clear button; the order shows no chip. The order and the kinds are one choice for the whole window and stay when the view changes, as typed words do; the order is remembered between launches, the kinds are not. An empty result names the kinds and the place ("No videos in Typography") with Show all kinds and Search the library. Under Most viewed a card's caption on hover or keyboard focus says "Viewed 11 times"; in the Trash it keeps its days left.

## The Trash, round 11 (2026-11-30)

Board R11-1, option A, as the orchestrator chose it. One quiet line under the toolbar says the rule once ("Items in the Trash are deleted after 30 days.") and holds "Empty Trash…"; the empty Trash has no line, and its empty state says items wait there for 30 days. The number is always the contract's constant. A card shows its days left only on hover or keyboard focus, in the card recipe's caption chip with a clock. In the Trash the selection bar and a card's menu offer Restore and "Delete Forever…" and nothing else that changes an item; Delete Forever is offered nowhere else, has no shortcut and no palette command.
Both questions end "This can’t be undone." with Cancel focused and the action in ink; a double click or a held Return acts once. Nothing leaves the grid until the core has deleted it, and the toast that says so ("Deleted 3 items forever") has no Undo. Items the thirty-day rule deletes leave quietly.

## Dragging onto the rail, round 11 (2026-11-30)

Board R11-5, options A and A, as the orchestrator chose them. One card travels as its own picture, 150 px wide with the drag shadow, and its place fades behind it; a selection travels as a fanned stack of up to three pictures, the pressed one on top, with an ink badge that counts them, and the selected cards fade in place. A card outside the selection travels alone and the selection stays. Over the rail the stack is drawn at 80 px and keeps clear of the row under the pointer, below it or, with no room below, above it, so the row's name shows. Escape, or a drop anywhere but a target, does nothing; nothing reaches the core before the drop.
The targets are the rail's collection rows, Hidden (not from Hidden) and Trash; All and Inbox take nothing. The row under the pointer takes the current row's fill and a 1.5 px ink edge, never Ember, and the words by the pointer say what the drop will do: "Add 12 items to Interiors", "Hide 3 items", "Move 3 items to Trash". The drop is the built action with its toast and Undo. Dragging is not offered in the Trash, and the rail's list scrolls while the pointer rests within 24 px of its top or bottom edge.
Dragging adds no keyboard shortcut: the selection bar's "Add to collection" stays the keyboard way. Dragging out of the window needs the Mac app and is a later lane.

## An agent at work, round 12 (2026-11-30)

Board R12-1, option A for acting, as the orchestrator chose it. The agents button says who is there: with nothing connected it is the plain button and opens nothing; a small ink dot while a paired app is connected ("Claude Desktop is connected"); the pause mark while agents are paused ("Agents are paused"). No Ember until an app acts.
While an app works, and for five seconds after its last command, the button steps out into the agent capsule of the recipes: the icon in Ember, the thin Ember edge, "<App> is <verb>" from one verb table, and Pause; several apps stack their letter tiles ("2 apps are working"). The search keeps its left edge and narrows from 420 to 320 px so that nothing overlaps. The capsule crossfades, nothing pulses, and a change of state is announced once.
A click on the button (also while paused) or on the capsule's words opens the popover: Pause all or Resume all, the connected apps, and under "Just now" the last five things agent apps did since the window opened, in the Agents page feed's words, with Undo for a change on hover and keyboard focus (the person's own change, so Cmd+Z takes it back); a search or a read has no Undo. The foot says how long activity is kept and opens the Agents page.
As the window narrows, the search gives way first, down to 200 px; then the app's name is cut with an ellipsis, never " is <verb>" or Pause (the capsule is never wider than 280 px); when the name would keep less than 48 px the capsule folds into the button with its dot, whose tooltip then says the capsule's sentence. The toolbar's own width decides, never the window's or an overflow, so the answer is the same both ways.

## Search with conditions, round 11 (2026-11-30)

- A search is words plus conditions; each condition is a chip inside the one search capsule, never a second row of glass. Every chip narrows (all must hold); the one kinds chip lists any of its kinds.
- The capsule widens into the free toolbar space only when its chips need it or its list is open; at rest it is unchanged. Chips stop at 170 px and collapse into "+N" from the last; the words keep 96 px.
- Typed forms (`tag:`, `in:`, `kind:`, `added:`, `untagged`) are a shortcut, not a language: the core never sees them, and one that matches nothing stays words.
- Recent searches are interface state kept on this Mac, like the card size; no Ember on a chip.

## Choosing dates and forgetting searches, round 13 (2026-12-07)

- "Choose dates…" turns the `added:` list into a picker in place: two typed fields beside one month; the ends are ink circles, the days between a neutral band, and Ember marks only keyboard focus.
- Chosen dates are local calendar days, To included; only the two bounds sent to the core are instants, worked out again at every run.
- A recent search is forgotten by its × or ⌘⌫, all of them by "Clear": no confirmation and no undo, because they are only shortcuts kept on this Mac.

## The extension's small panel, round 17 (2026-12-08)

- Two rows like a menu, "Save this page" and "Capture visible page", sit under the header and never move; the result is drawn under them, and the foot says the right-click does the rest.
- A capture shows its own small picture; a right-click save keeps its glyph, because the popup never fetches anything.
- "Show in Squurl" brings the window forward with the save selected; while Squurl is closed the button reads "Open Squurl", and nothing else ever starts the app.

## Where the mockups live

The Claude Design canvas "Squurl brand directions". Page 1 holds round 1 (directions A, B and C). Page 2, "Round 2 · C refined", holds C1, C2 and the deep dive of C1.
