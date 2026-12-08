# Spike DO0: dragging saves out of the window

## In short

Take candidate B: the page's drag (DR1) runs as today, and the first pointer move outside the window calls `shell.beginFileDrag`. In a tiny AppKit probe that copies the shell's drag source, the call reached the native side 0.72 to 4.86 ms (median 1.2) after the view got its first drag event outside the window, and the native session began 2.28 to 9.27 ms after it (median 3.1), ten runs on 8 December (the load was not recorded). In those runs the page logged nothing when the session began: no `pointercancel`, no lost capture, no HTML5 drag event, though it listened for each (see the limits below). So the page should end its own drag when it calls rather than wait for an event. What a real mouse gives (the drop in Finder, a return over the window, Escape) needs the hand check below.

## Facts, confirmed at 9e582d7

- DR1's drag is pointer events: cards are `draggable={false}` (packages/app/src/grid/MasonryGrid.tsx line 194), `DRAG_SLOP = 4` (249), `setPointerCapture` past the slop (450 to 455), listeners 538 to 549, `onItemDragStart` called at 411, `onMove` at 446; drop.ts lines 1 to 6 and `elementFromPoint(...).closest("[data-drop]")` at 27.
- `shell.beginFileDrag`: native/Sources/SquurlShell/Native/NativeCommands.swift lines 155 to 201, registered at 84, `dragEventMaxAge = 2` at 59; guards in order: busy, an event (last dragged or down) under 2 s old and the left button held, 1 to 500 items; files resolved (`resolveFiles`, 295: a ref with no file is `badRequest`); the button checked again (179); a pile of 64 px Finder icons, 6 px apart for the first six. BRIDGE.md line 85. Nothing calls it, and no test does.
- ShellWebView.swift: `lastMouseDown`/`lastMouseDragged` (10, 11, set at 25 and 44); the mask is `.copy` outside the app, `[.copy, .generic]` inside (97 to 102); `performDragOperation` keeps the drop's files for `shell.takeDrop` (80 to 86).
- The window's drop handler: packages/app/src/shell/Shell.tsx 745 to 768 (listeners 779 to 782) calls `ingest(files, host.intake?.drop)`; apps/mac-ui/src/hosts.ts line 56. A save dropped back would not become a new save: `items.add` reports an exact duplicate by content (packages/api/src/items.ts line 328) and the page toasts "already in your library" (Shell.tsx 729 to 735). READ in the code, NOT RUN.
- Parity row `view.drag-out` is now docs/parity.yaml line 302, `in-progress`.

## The candidates

| | A: native at once | B: native at the edge (taken) | C: a modifier key |
| --- | --- | --- | --- |
| Inside the window | the system pile replaces the DragStack; the page gets only HTML5 drag events | DR1 unchanged: DragStack, row words, rail scroll | DR1 unchanged |
| At the edge | nothing changes | the DragStack goes and the session begins about 3 ms later (scripted); how the hand-over looks needs hands and is Will's | nothing; a plain drag stops at the edge |
| Back over the window | the rail rows light from HTML5 `dragover` | the native drag is now HTML5 events; the rail could light from them (the probe's page has the handler; not run) | as A |
| Drop back on the window | on a rail row: the drop; elsewhere: today's window handler ingests it (a duplicate toast) unless it knows the drag is Squurl's own | the same, with the page's own "drag out running" flag as the marker | as A |
| Escape | the system cancels | inside: DR1's Escape; outside: the system's (the pile flies back, answer `none`) | as A or DR1 |
| Code | rewrite DR1 onto HTML5 drag; every rail drag pays the native round trip and 64 px icons | one branch in the grid's move handler, a host method, an "own drag" flag | a second gesture to learn and to find |

A costs the board's drag look everywhere; C costs a person a gesture nobody discovers. B keeps round 11's drag and adds dragging out where a person already expects it.

## How to run

`spikes/drag-out/run.sh [runs]` builds the probe with `swiftc` into `$TMPDIR/sq-drag-out` (or `DRAG_OUT_TMP`) and runs it once per run (default 10) with no window shown and no focus taken, then once with the 600-save card, then prints the timings from `events-scripted.log`; it exits 1 when a run misses a step, a run is missing, the 600 run gives no `badRequest`, or the log shows a session (`run.sh summary <log> <runs>` checks a kept log). Scripted mode NEVER begins a drag session: it logs the session it would begin and answers `none`, and any `beginDraggingSession` on the view (the probe's or one WebKit starts) exits the probe first; the probe shows a window only with `--hand`. The reviewer's one scripted run (8 December, load average about 100) logged `would-begin-session` ten times and no session: crossing to call 1.04 to 51.40 ms (median 4.7). `spikes/drag-out/run.sh hand` opens a window and begins real sessions: it is for Will at the Mac, never a script or an agent. The probe is DragOut.swift (the shell's drag source and mouse bookkeeping, copied) and page.html (a pointer drag with a 4 px slop, a stack, two rail rows).

The measurements above come from three runs made once, on 8 December between 12:54 and 12:56 (lane logs run1.log to run3.log and events-scripted.log; run3 gave the ten timings; run1 and run2 gave none and one), when scripted mode still began real sessions. Those sessions followed Will's real pointer over the app he was typing in, so they are not repeatable by rule (brief, 13:05): no script may begin a drag session again.

## What a script proved, and what it cannot

- Proved by those runs: the page's drag crosses the edge and calls; the call's guards pass with the latest drag event (1.0 to 5.4 ms old at the session, median 1.6, far inside 2 s); the session begins; the timings above; 600 items answer `badRequest` before any file is touched.
- The probe feeds synthesized `NSEvent`s straight to the view (an unshown window's `sendEvent` delivers no mouse event; posting `CGEvent`s would need Accessibility) and stands in for the held button with a flag, because `NSEvent.pressedMouseButtons` is the real mouse. RUN: the page saw `buttons=0` at every crossing (all ten), so a test that synthesizes events must not rely on `e.buttons`; that WebKit reads the real mouse for it is inferred, not read.
- A session begun from a window never on screen never ends (no `endedAt` within 2 s, in all ten runs), so the answer, a drop, a return over the window and Escape cannot be scripted. NOT PROVEN BY A SCRIPT, waiting for hands: the drop in Finder, what the page gets when a real session begins and on a return (`dragenter` types), Escape, and the visible hand-off from the DragStack to the pile. The method's limit for "the page logged nothing": the page listened for `pointercancel`, `lostpointercapture`, `dragenter`, `dragover`, `dragleave` and `drop`, but the window was never on screen and the session followed the real pointer elsewhere, so no drag event could reach it; whether a real session from a visible window sends any of them is for the hand check. The page's later `pointerup` in the log is the probe's own synthesized mouse-up; under a real drag AppKit's session takes the mouse-up, so DR1 may never see one (hand check).

## Hand check (five steps)

1. Will, at the Mac, runs `spikes/drag-out/run.sh hand`; it prints a drop folder in the temporary folder. `open` that folder in Finder beside the window.
2. Drag "3 saves" over Interiors: the stack follows and the row lights. Release: the log says `page-drop a`.
3. Drag "3 saves" out of the window into the Finder window: the pile replaces the stack at the edge, Finder shows the copy badge, three files land, the log says `answer copy`.
4. Drag "1 save" out, come back over Interiors and release: the row lights and the log says `own-drop on rail row a` and no `foreign-drop`. Drag it out again and press Escape: the pile flies back and the log says `answer none`.
5. Quit and keep `$TMPDIR/sq-drag-out/events.log`: what the page got when the session began and on the return (`dragenter` types) is the fact DO1 builds on.

## What DO1 would change

Every name below (`leave`, `dragOut`, the flag) is a placeholder: the names and what the page does with a drag that comes back are for Fable, not this spike.

- MasonryGrid.tsx `onMove`: when a dragging card's move leaves the viewport, hand off: release capture, end the page drag as cancelled (no drop), tell the `ItemDragSession` it left. drop.ts: the session clears its target and hands the selection's media refs to the host.
- packages/app/src/host.ts `HostServices` (line 9): an optional method that asks for the native drag and answers `"copy" | "none"`; absent in a browser, where the drag stops at the edge as today. apps/mac-ui/src/hosts.ts: it asks `shell.beginFileDrag`. `beginFileDrag` itself needs no change for files.
- Shell.tsx's window drop handler (745 to 768): must know a drag-out is running, so that its own files are never added again.
- Listed for DO1 and Fable, not chosen here: links (the board says a link file) and notes (text), which `beginFileDrag` cannot carry today (files only); a drag back over the window (the rail takes it, or the whole window ignores it; a duplicate toast or silence); more than 500 items (the command refuses them); how the hand-over at the edge looks (Will).
