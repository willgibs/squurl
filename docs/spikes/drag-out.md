# Spike DO0: dragging saves out of the window

## In short

Take candidate B: the page's drag (DR1) runs as today, and the first pointer move outside the window calls `shell.beginFileDrag`. In a tiny AppKit probe that copies the shell's drag source, the call reached the native side 0.72 to 4.86 ms (median 1.2) after the view got its first drag event outside the window, and the native session began 2.28 to 9.27 ms after it (median 3.1), ten runs, load average about 10. The page received nothing when the session began: no `pointercancel`, no lost capture, no HTML5 drag event. So the page must end its own drag at the moment it calls, never wait for an event. What a real mouse gives (the drop in Finder, a return over the window, Escape) needs the hand check below. Measured 8 December, displays awake, screen not locked.

## Facts, confirmed at 9e582d7

- DR1's drag is pointer events: cards are `draggable={false}` (packages/app/src/grid/MasonryGrid.tsx line 194), `DRAG_SLOP = 4` (249), `setPointerCapture` past the slop (450 to 455), listeners 538 to 549, `onItemDragStart` called at 411; drop.ts lines 1 to 6 and `elementFromPoint(...).closest("[data-drop]")` at 27.
- `shell.beginFileDrag`: native/Sources/SquurlShell/Native/NativeCommands.swift lines 155 to 201, registered at 84, `dragEventMaxAge = 2` at 59; guards in order: busy, an event (last dragged or down) under 2 s old and the left button held, 1 to 500 items; files resolved (`resolveFiles`, 295: a ref with no file is `badRequest`); the button checked again (179); a pile of 64 px Finder icons, 6 px apart for the first six. BRIDGE.md line 85. Nothing calls it, and no test does.
- ShellWebView.swift: `lastMouseDown`/`lastMouseDragged` (10, 11, set at 25 and 44); the mask is `.copy` outside the app, `[.copy, .generic]` inside (97 to 102); `performDragOperation` keeps the drop's files for `shell.takeDrop` (80 to 86).
- The window's drop handler: packages/app/src/shell/Shell.tsx 745 to 768 (listeners 779 to 782) calls `ingest(files, host.intake?.drop)`; apps/mac-ui/src/hosts.ts line 56. A save dropped back would not become a new save: `items.add` reports an exact duplicate by content (packages/api/src/items.ts line 328) and the page toasts "already in your library" (Shell.tsx 729 to 735; read, not run).
- Parity row `view.drag-out` is now docs/parity.yaml line 302, `in-progress`.

## The candidates

| | A: native at once | B: native at the edge (taken) | C: a modifier key |
| --- | --- | --- | --- |
| Inside the window | the system pile replaces the DragStack; the page gets only HTML5 drag events | DR1 unchanged: DragStack, row words, rail scroll | DR1 unchanged |
| At the edge | nothing changes | the DragStack goes, the pile appears about 3 ms later (scripted), drawn from the last drag event's point | nothing; a plain drag stops at the edge |
| Back over the window | rail takes HTML5 drops | the native drag is now HTML5 events: the rail can take it (the probe's page does), the rest of the page must ignore it | the modifier drag is native, as in A |
| Escape | the system cancels | inside: DR1's Escape; outside: the system's (the pile flies back, answer `none`) | as A or DR1 |
| Code | rewrite DR1 onto HTML5 drag; every rail drag pays the native round trip and 64 px icons | one branch in the grid's move handler, a host method, an "own drag" flag | a second gesture to learn and to find |

A costs the board's drag look everywhere; C costs a person a gesture nobody discovers. B keeps round 11's drag and adds dragging out where a person already expects it.

## How to run

`spikes/drag-out/run.sh [runs]` builds the probe with `swiftc` into `$TMPDIR/sq-drag-out` (or `DRAG_OUT_TMP`) and runs it once per run (default 10) with no window shown and no focus taken, then once with the 600-save card, then prints the timings from `events-scripted.log`. Scripted mode now NEVER begins a drag session: it logs the session it would begin and answers `none`, so it times the crossing and the call only. `spikes/drag-out/run.sh hand` opens a window and begins real sessions: it is for Will at the Mac, never a script or an agent. The probe is DragOut.swift (the shell's drag source and mouse bookkeeping, copied) and page.html (a pointer drag with a 4 px slop, a stack, two rail rows).

The measurements above come from three runs made once, on 8 December between 12:54 and 12:56 (lane logs run1.log to run3.log and events-scripted.log; only run3 gave timings), when scripted mode still began real sessions. Those sessions followed Will's real pointer over the app he was typing in, so they are not repeatable by rule (brief, 13:05): no script may begin a drag session again.

## What a script proved, and what it cannot

- Proved by those runs: the page's drag crosses the edge and calls; the call's guards pass with the latest drag event (about 1 ms old, far inside 2 s); the session begins; the timings above; 600 items answer `badRequest` before any file is touched.
- The probe feeds synthesized `NSEvent`s straight to the view (an unshown window's `sendEvent` delivers no mouse event; posting `CGEvent`s would need Accessibility) and stands in for the held button with a flag, because `NSEvent.pressedMouseButtons` is the real mouse. WebKit reports `buttons=0` for these events: the page must not test `e.buttons` to decide.
- A session begun from a window never on screen never ends (no `endedAt` within 2 s, in all ten runs), so the answer, a drop, a return over the window and Escape cannot be scripted. NOT PROVEN BY A SCRIPT, waiting for hands: the drop in Finder, what the page gets when a real session begins and on a return (`dragenter` types), Escape, and the visible hand-off from the DragStack to the pile. The page's later `pointerup` in the log is the probe's own synthesized mouse-up; under a real drag AppKit's session takes the mouse-up, so DR1 may never see one (hand check).

## Hand check (five steps)

1. Will, at the Mac, runs `spikes/drag-out/run.sh hand`; it prints a drop folder in the temporary folder. `open` that folder in Finder beside the window.
2. Drag "3 saves" over Interiors: the stack follows and the row lights. Release: the log says `page-drop a`.
3. Drag "3 saves" out of the window into the Finder window: the pile replaces the stack at the edge, Finder shows the copy badge, three files land, the log says `answer copy`.
4. Drag "1 save" out, come back over Interiors and release: the row lights and the log says `own-drop on rail row a` and no `foreign-drop`. Drag it out again and press Escape: the pile flies back and the log says `answer none`.
5. Quit and keep `$TMPDIR/sq-drag-out/events.log`: what the page got when the session began and on the return (`dragenter` types) is the fact DO1 builds on.

## What DO1 would change

- MasonryGrid.tsx `onMove`: when a dragging card's move leaves the viewport, hand off: release capture, end the page drag as cancelled (no drop), call the session's new `leave?(e)`. drop.ts: the session clears its target and hands the selection's media refs to the host.
- packages/app/src/host.ts `Host`: an optional `dragOut?(items: MediaRef[]): Promise<"copy" | "none">`; absent in a browser, where the drag stops at the edge as today. apps/mac-ui/src/hosts.ts: `dragOut` asks `shell.beginFileDrag`.
- Shell.tsx drop handler: while a drag-out runs, its `dragenter`/`drop` never show "dropping" and never ingest; the rail rows take the returning drag through drop.ts's `targetAt` on `dragover` (the probe's page shows the shape). `beginFileDrag` itself needs no change for files.
- DO1 must answer, not this spike: links (the board says a link file) and notes (text), which `beginFileDrag` cannot carry today (files only); a return over the window that must never add its own files again, even as a duplicate toast; more than 500 items (the command refuses them).
