# @squurl/canvas

A board: a free canvas of items, words, colors, arrows and frames. No framework, no transport. It speaks the contract's Boards commands (`packages/api/README.md`, "Boards") and is drawn and worked on in the page. Its stories are `Canvas/Board` in the workbench.

## Putting one on a page

```ts
import { BoardEngine, BoardView, pictures } from "@squurl/canvas";
import "@squurl/canvas/canvas.css"; // after the tokens

const engine = new BoardEngine(await client.call("boards.get", { id }), {
  send: ({ ops }) => client.call("boards.applyOps", { id, ops }),
  read: () => client.call("boards.get", { id }),
  newID: () => ulid("nod"),
  refused: (command, error) => { /* say so; it is already taken back */ },
  gone: () => { /* the board was deleted forever */ },
});
client.subscribe((e) => {
  if (e.event === "board.changed" && e.boardId === id) engine.receive(e, agentNameOf(e.clientId));
});
client.onReconnect(() => engine.reconnected());

const view = new BoardView(host, {
  engine, label: board.name, draw, small, name, insets, viewport: "fit", open, menu,
});
```

When it closes: `view.destroy()`, then `engine.close()`, which still sends what was being gathered.

## What is whose

- **Undo is the core's.** The board leaves Command Z alone. `await engine.settled()` first, so that everything done so far has been answered, then `history.undo` with the activity that `send` was answered with. What comes back arrives as `board.changed` and finds its place by itself.
- **One gesture is one command.** Commands go one at a time, in order. Arrow keys are gathered until they have been still for 600 ms. A gesture shows at once and stays shown until a board that holds it has arrived.
- **`receive` takes every `board.changed`,** the app's own among them, in any order. Pass a name as `by` only for an agent: its changes are then played one after another under its cursor.
- **Changes to items are not changes to the board.** When an item goes to the Trash, comes back or is measured, call `engine.updateItems` with its `BoardItem`.
- **`boards.arrange` and `boards.addItems` are the host's to call,** after `engine.settled()`. Their event does the rest.
- **How an item is drawn is the host's** (`DrawItem`): it gets an element, the item, its crop, its box and about how many pixels it covers, and is told when any of that changes. `pictures()` draws plain pictures. A `mark` keeps its size on screen, such as the days left in the Trash.
- **From far the board draws pictures itself.** Past about 120 things in view it asks `small(item)` for the address of the smallest picture there is and draws all of them on one canvas; only words stay elements. Without `small` they show as their color. Once the view is still and fewer are in view, they are the host's elements again.
- **What lands covers nothing.** Pasted words (`write`), `place`, `addColors`, `putColor` and a tool ended with Return look for the free place nearest the middle of the view (`free.ts`), choose what they put there and bring it into view. Only a hand puts one thing on another.
- **Words are never lost to another's.** When someone else changed a text while it was typed in, theirs stay and the ones typed stand under them as a text of their own; `parted` says so. A text that would be longer than one holds is refused before any of it is there (`tooLong`).
- **The controls are the host's.** `view.state` with `view.subscribe` says the zoom, the tool, what is being typed or cropped and how the words look (it fits `useSyncExternalStore`); `engine.selection` with `engine.subscribe` says what is chosen. Put `data-board-keep` on controls that act on words while they are typed, and on the menus they open, so that pressing one does not end the typing; give the focus back to `view.keysAt`, which is the words while there are some.
- **`tools: false`** leaves out the keys and the double click that make new words, arrows, frames and colors, for a host that shows no controls for them.
- **In and out.** `comeFrom` lets things fly to their places from where the page showed them before. `rectOf` and `setHidden` say where a thing is in the window and leave its place empty while it flies to a larger view. `pictureViewport` is how a cover looks at a board, for a way from one to the other.
- **`insets`** is the room the floating controls take. A board that was fitted fits again when `setInsets` changes it.

## Bringing things in

While a drag is over the board call `view.carry(things, event)` for every move, with the same array; `view.cancelCarry()` when it leaves. `view.dropCarried()` puts saved items on the board and answers where they landed. For files not saved yet, carry their sizes (or 0 by 0), save them, then `view.place(items, landing)`.

## Drawing only

`BoardPicture` draws a board without any way to work on it: a cover from `Board.preview`, or a whole board for its picture (`words: true` adds frame titles and the hex on colors).

For a picture of a board, `still()` says what is on it, how large it comes out and how the page looks at it: the whole board with room around it, or one frame alone as a page. Give its `size`, `viewport` and `density` to `BoardPicture`; `wordHeights` measures the words first, since they are as tall as they are drawn.

## Inside

`model.ts` and `ops.ts` are the document; `engine.ts` its life with the core; `edit.ts` what a hand means, as operations; `snap.ts`, `crop.ts`, `arrow.ts`, `free.ts`, `colors.ts` and `geometry.ts` pure sums. `view.ts` ties together `camera.ts` (where the board is looked at from), `nodes.ts` (the things as DOM), `far.ts` (the same from far), `still.ts` (how a picture of it is laid out), `overlay.ts` (what is drawn over them), `gestures.ts` and `carry.ts` (what a pressed pointer does), `cropping.ts` (crop mode), `typing.ts` and `words.ts` (typing), `keys.ts` (the keyboard), `glide.ts` and `hand.ts` (motion). Measure with `CANVAS_PERF=1` (`apps/workbench/tests/interaction/canvas-perf.spec.ts`).
