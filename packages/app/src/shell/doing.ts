// What a person does to the library: adding to it, changing what is in it, and taking that back. One chunk (./parts.ts): the first
// screen shows nothing of it. Asked for sooner, it waits in line for this (acts.ts). With it come the commands for
// it that the palette lists and the menu bar runs.
export { collectionActs } from "../collections/collectionActs.ts";
export { appearanceCommands, textSizeCommands, windowCommands } from "../palette/builtins.ts";
export { add, save } from "./adding.ts";
export { actOn, restoreItems, untag } from "./itemActs.ts";
export { UndoSession } from "./undoSession.ts";
