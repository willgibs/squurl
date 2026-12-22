# 0014. Boards is in 1.0, and what a board's data is

Status: accepted (21 December 2026). Replaces "Boards waits" in 0011; the rest of 0011 stands.

## Context

0011 left Boards for an update. Arranging what you saved is the step between collecting and using it, and it is the best thing an agent can do in front of you. The design is accepted, and there is time to build it before the launch.

A board's data is the most expensive part to change later: it is saved in libraries, two clients write it at once, and from the first release the contract only grows. So the contract lands first, and both cores and the canvas are built against it at the same time.

## Decision

**Boards is in 1.0:** a free canvas with items, words, colors, arrows and frames; tidy rows, columns and grids; the library in a panel beside the board; a picture of the board; and an agent that can build one. There are no sticky notes: words sit on the board itself. Rotation, groups, locks, arrows that follow what they point at, a pencil, shapes, a board's own background, PDF and copying a board wait. Each can be added without changing what is here.

**A thing on a board is a box and one of five kinds,** each in a field of its own rather than named by a tag. A client that meets a kind it does not know still has a whole thing it can move, order and remove; a tagged union would make the entire board unreadable to it. A new kind sent to an older core arrives as a thing without a kind and is refused, not half kept. For the same reason an arrow is the diagonal of its box: moving is the same for every kind.

**Changes name fields, and the last one wins, field by field.** A person who moves a picture and an agent that resizes it both keep their work. A client that must not overwrite says what it expects to find, and then all of its command happens or none does. A rev for each thing would refuse more than it should, and a client that sends its next change before the last answer does not know the rev yet.

**Order is a number between two others,** not a place in a list, so moving one thing to the front writes one row and two clients can do it at once.

**The core works out layouts.** An agent cannot see where things are, so it asks for rows and gets even ones. The rule uses only arithmetic that every language does alike, and a shared list holds both cores to the hundredth of a pixel. It keeps the area things take, so asking twice changes nothing.

**Redo is the undo of an undo.** `history.undo` already does this, back and forth and for a batch, so there is no second history to keep right. An open board follows by `board.changed`, which carries whole things and the revs that show whether one was missed.

**Nothing leaves a board silently.** An item in the Trash keeps its place. When an item is deleted forever its place stays, empty and nameless, with its box. Removing a frame leaves what it held. A board has thirty days in the Trash, and deleting one never deletes an item.

**Organize includes boards from now on.** An app paired before does not get them until the person picks its level again: consent is not widened behind anyone's back. What an agent reads on a board is listed as its other reading is. The change event carries what is on the board, so it goes to the app alone.

## Consequences

- `docs/parity.yaml` says of Boards only what is built. What waits is the list above.
- The store has had `boards` and `board_nodes` since its first version, but as they stand they delete a place with its item, and what a frame holds with the frame. A migration changes both before anything is written there.
- The frozen copy of the contract is of 1.0.0, so no test holds these shapes yet. They may still be corrected until the first release, which has to freeze them.
- `not-yet.json` in the conformance suite says which core does not answer a command yet. Its scenarios wait, and the run fails once the core answers and the list still says otherwise.
