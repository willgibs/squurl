// A collection file somebody looks around in: as in the Mac's core, a library of its own that can only be
// read, with what came out of the file and nothing of the person's (the shell's BRIDGE.md, "A collection
// file").
import type { MoveID } from "@squurl/api/types";
import { type MockConnection, MockLibrary, type MockOptions } from "./library.ts";

/** All that may be asked of it, as in the Mac's core (`OpenedCollection.commands`). */
export const OPENED_COMMANDS = [
  "library.info",
  "items.query",
  "items.get",
  "items.pages",
  "collections.list",
  "tags.list",
] as const;

/** What one looks around in while the move `id` of `library` waits; undefined for any other move. */
export function openedLibrary(
  library: MockLibrary,
  id: MoveID,
  options: MockOptions = {},
): { library: MockLibrary; connection: MockConnection } | undefined {
  const saved = library.moves.openedOf(id);
  if (!saved) return undefined;
  const own = new MockLibrary({ ...options, items: 0 });
  own.moves.fill(own.connect().client, saved);
  return {
    library: own,
    connection: own.connect({ scopes: ["read"], allowedCommands: OPENED_COMMANDS }),
  };
}
