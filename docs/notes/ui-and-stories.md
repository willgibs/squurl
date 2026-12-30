# Interface packages and stories

## Base UI and React
- Base UI 1.9 modal focus guards hand focus on a frame late and the page behind is only `aria-hidden`: a modal popup takes `holdTabInside` (Dialog.tsx) as its ref.
- Two Base UI roots are not one floating tree: a synthetic Escape reaches every root listening on the document, and `useDismiss` stops an Escape a later panel needed. Close popups through `actionsRef`.
- A menu unmounted in the same render that closes it gives no focus back in WebKit: keep it mounted with `open={false}`. A dialog without a Base UI trigger names its opener in `finalFocus`.
- A focused control that unmounts, hides or becomes `disabled` drops focus to the body. In the app's window one rule catches it (`packages/app/src/shell/focusKept.ts`): two frames later the focus goes to the row beside it, the popover it was in, or what the keys act on. Name a place only where a better one exists, within those two frames. Use `aria-disabled` for a control waiting on the core. To ask whether nothing has the focus, use `focusIsFree`.
- What the browsers say as the focused control goes: `focusout` in both for inert, hidden, `display: none`, `visibility` (also at the end of its transition) and disabled; for a control taken out of the page Chromium says it, WebKit nothing.
- Setting `inert` on an ancestor of the focused element drops focus at once in Chromium, before layout effects.
- A single-select ToggleGroup lets the pressed item unpress and never reports a value of "": guard it and use a sentinel.
- `flushSync` from an effect is deferred; hand the choice to `queueMicrotask`.
- State set in a `ResizeObserver` is drawn after the frame: the page shows its new size once with what was laid out for the old one, unless some other observer happens to call `flushSync` after it. Use `onResize` (`packages/ui/src/resize.ts`). Its `flushSync` also draws whatever else was waiting, up to a whole new page or a tooltip, and a box that comes up, or changes, at or above the depth being told raises "ResizeObserver loop completed with undelivered notifications". `onResize` watches its boxes from the next frame on, so they are never too late; an observer made by hand is on its own. It must not change the box it watches, and must let go of one that leaves the page, which counts as of no size at almost no depth. The walks (`apps/mac-ui/real/sizes.ts`) say whose box it was. To read what a frame shows, read in the last of a chain of observers that goes deeper than the page (`first-frame.spec.ts`), since each round of them can change the next.
- React StrictMode runs effect cleanups once on mount: release in cleanup, re-acquire in the effect.
- Only Base UI's triggers are in the first chunk; the Root of a menu, popover or hint comes with its content (`popupPart.tsx`), joined by a `handle`. So a trigger's `elementProps` win over what Base UI's Root gives it: `aria-expanded` passed to it for good would never change. A Root that mounts already open plays no opening: it is closed for its first commit (`useRootOpen`).
- Base UI's triggers cannot come later than their buttons (it would take 18 KB off the first chunk). A hint's trigger adds its `mouseenter` listener once, in an effect, to what its ref holds then (`useHoverReferenceInteraction`). Handed to a button of our own afterwards, that ref is late as soon as the button has a second trigger, a menu's or a popover's: its hint never shows, and nothing says so.
- `.sq-shell` is `position: fixed`, a stacking context: anything inside sits under body-level portals. Layers are tokens (`--sq-layer-*`); a new modal surface provides `PopupLayer` or its menus open under it.

## Input
- An assistive press arrives as a lone `click` with no pointer events: detect real input from pointer events only.
- A held Return repeats `keydown`: buttons that act on Enter refuse `e.repeat`; a control that moves or changes what is under the pointer guards its click with `e.detail <= 1`. Toasts and a dialog's actions do it for all their buttons (`Toast.tsx`, `Dialog.tsx`).
- In the focused view the Shell takes Escape, Space and arrows in the capture phase from any non-text target. An open menu keeps its keys, and a button or link reached by keyboard keeps Space. `:focus-visible` cannot say which those are: any key turns it on for a control that a click (Chromium) or a script after a click (WebKit too) focused.
- Check `e.isComposing || e.keyCode === 229` before treating Enter or Escape as commit or cancel.
- React moves a keyed node to reorder, which drops pointer capture in Chromium: a live-reordering drag listens on `window`.

## Data and text
- Every untrusted name (files, titles, tags, collections, agents) renders through `cleanName`, `tagName`, `displayName` or `cleanUntrustedText`; React text alone keeps direction and invisible characters.
- A tag picked from a list goes to the core by its exact stored name, never the cleaned one. Cut strings for the schema in UTF-16 units but between code points.
- `items.query` without a cursor is remembered in a ring: a per-keystroke query must debounce or it evicts the grid's cursor.
- The grid's `RecordCache` holds records only near the visible cards: act on a whole selection after `items.get` (500 ids at most).
- `packages/ui` cannot import `@squurl/api`: contract constants reach it as props.
- A remembered choice is an entry in `PREFERENCES` read with `usePreference`, schemas in `zod/mini` (classic Zod would enter the page bundle).

## Stories
- Stories that load data mark `data-settling` until done; a section that loads later renders `<span data-settling hidden />`.
- Every named export of a `*.stories.tsx` is a story: keep helpers unexported.
- Stand-ins: `window.__useFakeHost` with `__hostMock` (`calls`, `refuse`, `hold`, `release`); many stories expose `__<name>Mock` hooks and `__remountShell()`. A story that refuses a command does so before calling the mock.
- A shelf out of view on the Collections page has no element: a test that looks for one by name uses a tall window, or scrolls to it first.
- The grid's scroller has its height only after a commit: a scroll position written before it is cut to the top by the browser while the controller believes it moved.
- Base UI gives the focus back when a menu or popover has left the page, about 100 ms after it closed, and with a `finalFocus` that names a target it does not look where the focus has gone since: the next menu opened in that time lost the keys or closed. `useFinalFocus` (`packages/ui/src/modal.ts`) looks. A `finalFocus` function that moves the focus itself has to heed its second argument.
- An `<img>` whose `src` is empty tells `error`, as one that could not be loaded does: look at the attribute before you take it for a picture that failed.
- `-webkit-line-clamp` ends its last line with "…" and still draws the lines after it, whose marks in tall scripts (Vietnamese, Thai, Arabic) reach up into the last one: `overflow: hidden` leaves a sliver of them. Do not hide them with a custom highlight: `::highlight()` with a transparent color leaves out other lines than its range in WebKit, and none at all for emoji. `HeadName.tsx` moves them out of the clip.
- Of text that is cut by `text-overflow`, WebKit gives a `Range` no wider than what is drawn of it, and in whole pixels: every letter past the cut has the width of the last one before it. Measure on a canvas with the element's `font` (`measure` in `CutName.tsx`).
- A row that cuts a person's own name with `text-overflow: ellipsis` also needs `unicode-bidi: plaintext; text-align: left`, or a long Arabic or Hebrew name loses its first words and not its last. A `<bdi>` inside such a row undoes it: what is isolated does not count for the row's direction (`names-either-way.spec.ts`).
