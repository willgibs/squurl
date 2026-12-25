// Where the library is (contract 1.1.0): what became of its disk, and moving it to another place. A
// thing of this Mac and of the app alone, answered by the app-level service, also while no library
// is open. Nobody else hears a disk's name or a path from here.
import { z } from "zod";
import { EarlierID, RelocationID } from "./primitives.ts";
import { named } from "./registry.ts";

const Count = z.int().nonnegative();
const Name = z.string().min(1);

export const PlaceState = named(
  "PlaceState",
  z.enum(["opening", "open", "disk_away", "not_there", "failed"]),
  {
    description:
      "opening: it is on its way. open: there it is. disk_away: it is on a disk that is not connected; it opens by itself when the disk comes. not_there: the disk is there and the library is not (found says what is). failed: it is at its place and did not open; the error of any library command says why. Squurl never makes a new library where one is missing: place.openNew does, when a person asks.",
  },
);

export const PlaceDisk = named(
  "PlaceDisk",
  z.object({
    /** As Finder shows it. */
    name: Name,
    /** The disk the person's home folder is on. */
    own: z.boolean(),
  }),
);

export const PlaceFound = named("PlaceFound", z.enum(["nothing", "another_library"]), {
  description:
    "What is where the library was. another_library: one with another id, which place.open opens when a person chooses it.",
});

export const LibraryPlace = named(
  "LibraryPlace",
  z.object({
    state: PlaceState,
    /** The library's path, or where it was last, with the person's home folder written as `~`. */
    displayPath: Name,
    /** The disk it is on, or was. Absent when that is not known. */
    disk: PlaceDisk.optional(),
    /** Set with not_there. */
    found: PlaceFound.optional(),
  }),
  { description: "Where the library is, and whether it is open." },
);

export const RelocationState = named(
  "RelocationState",
  z.enum(["looking", "ready", "moving", "finishing", "ended", "cut_short"]),
  {
    description:
      "looking: the library is being counted. ready: counted, and nothing is done yet. moving: it is being copied, and everything can be read and changed meanwhile. finishing: the last of it is copied and the library opens at its new place; changes wait. ended: end says how. cut_short: why says what stood in the way; the library is where it was, whole, and place.move goes on.",
  },
);

export const RelocationWay = named("RelocationWay", z.enum(["copy", "rename"]), {
  description:
    "copy: to another disk. Every file is read back from there, and only then the library is used there. rename: the place is on the same disk, so nothing is copied and no room is freed.",
});

export const RelocationEnd = named(
  "RelocationEnd",
  z.object({
    /** The path of the library there, with the person's home folder written as `~`. */
    displayPath: Name,
    /** The name of the folder it is in; of the disk when it lies in no folder. */
    folder: Name,
    disk: PlaceDisk.optional(),
  }),
);

export const RelocationBlock = named(
  "RelocationBlock",
  z.enum([
    "no_room",
    "cloud",
    "network",
    "read_only",
    "not_allowed",
    "same_place",
    "inside_library",
    "in_trash",
    "file_too_large",
  ]),
  {
    description:
      "Why the library cannot go there. no_room: room says how much is needed. cloud: a service such as iCloud Drive or Dropbox keeps the folder, and would change the library's files while Squurl writes them. network: the folder is on another machine. read_only and not_allowed: nothing can be written there, or macOS does not let Squurl. same_place: it is there already. inside_library: the folder is in this library or in another. in_trash: the folder is in the Trash. file_too_large: the disk's format cannot hold one of its files.",
  },
);

export const RelocationRoom = named(
  "RelocationRoom",
  z.object({
    /** What has to be free there, in bytes, with some to spare. */
    needed: Count,
    /** What is free. */
    free: Count,
  }),
);

export const RelocationWaitKind = named(
  "RelocationWaitKind",
  z.enum(["folders", "opened_collection"]),
  {
    description:
      "folders: folders that are still coming in. opened_collection: a collection file that is open to be looked at.",
  },
);

export const RelocationWait = named(
  "RelocationWait",
  z.object({
    kind: RelocationWaitKind,
    /** The name of the folder or the collection. */
    name: Name,
  }),
  { description: "What the last step waits for, once the rest is copied." },
);

export const RelocationStop = named(
  "RelocationStop",
  z.enum(["squurl_ended", "disk_away", "no_room", "unreadable", "not_kept", "failed"]),
  {
    description:
      "squurl_ended: Squurl was quit or ended. disk_away: a disk was disconnected; the move goes on by itself when it is back, unless Squurl ended meanwhile. no_room: the disk filled up. unreadable: a file of the library could not be read (file says which). not_kept: a file read back from there was not what had been written (file says which). failed: anything else.",
  },
);

export const RelocationOutcome = named("RelocationOutcome", z.enum(["done", "stopped"]), {
  description: "done: the library is at its new place. stopped: place.stop ended it.",
});

export const RelocationOld = named("RelocationOld", z.enum(["in_trash", "left"]), {
  description:
    "What became of the copied library at its old place. in_trash: it is in the Mac's Trash; Squurl deletes none. left: it stays, since the disk has no Trash or something in it was changed after it was copied.",
});

export const Relocation = named(
  "Relocation",
  z.object({
    id: RelocationID,
    state: RelocationState,
    way: RelocationWay,
    from: RelocationEnd,
    to: RelocationEnd,
    /** The items in the library. */
    items: Count,
    /** The size of all that goes along, in bytes: as far as it is counted while looking. */
    bytes: Count,
    /** How many of the bytes are there and were read back. */
    copied: Count,
    /** Set for a copy, once it is counted. */
    room: RelocationRoom.optional(),
    /** Set while place.move would be refused. */
    blocked: RelocationBlock.optional(),
    /** With cloud: the service's name. */
    cloud: Name.optional(),
    /** The disk's format is one that a pulled cable can damage (ExFAT, FAT). */
    fragile: z.boolean().optional(),
    /** A library of its name is there already and stays: this one gets another name. */
    beside: z.boolean().optional(),
    waits: RelocationWait.optional(),
    /** Set when it was cut short. */
    why: RelocationStop.optional(),
    /** With unreadable and not_kept: the file's name. */
    file: Name.optional(),
    /** Set when it has ended. */
    end: RelocationOutcome.optional(),
    /** Set when a copy is done. */
    old: RelocationOld.optional(),
  }),
  { description: "The library on its way to another place, or about to be." },
);

export const EarlierLibrary = named(
  "EarlierLibrary",
  z.object({
    id: EarlierID,
    /** Where it was last. */
    displayPath: Name,
    disk: PlaceDisk.optional(),
    /** It is there now, so place.openEarlier can open it. */
    there: z.boolean(),
  }),
  {
    description:
      "A library that Squurl left for another: it was missing when a person opened one in its stead, or open when they went back to an earlier one. It is as it was, and place.openEarlier goes back to it. It is remembered until it is opened or place.forgetEarlier names it. Only an open one with nothing in it is not remembered when it is left. One that was moved is here once, and not while it is the one that is open; a copy has the same id and is another library, so both can be here, each with its place.",
  },
);

export const PlaceGetParams = named("PlaceGetParams", z.object({}));

export const PlaceGetResult = named(
  "PlaceGetResult",
  z.object({
    place: LibraryPlace,
    /** The one under way, about to be, cut short, or ended and not put away yet. */
    relocation: Relocation.optional(),
    /** The one left last comes first. Absent while there is none. */
    earlier: z.array(EarlierLibrary).optional(),
  }),
);

export const PlaceLookParams = named(
  "PlaceLookParams",
  z.object({
    /** The absolute path of the folder the library is to lie in. */
    path: z.string().min(1).max(1024),
  }),
);

export const RelocationParams = named("RelocationParams", z.object({ id: RelocationID }), {
  description: "One relocation. Fails with NOT_FOUND when place.get does not have it.",
});

export const RelocationResult = named("RelocationResult", z.object({ relocation: Relocation }));

export const PlaceOpenParams = named(
  "PlaceOpenParams",
  z.object({
    /** The absolute path of a library. */
    path: z.string().min(1).max(1024),
  }),
);

export const PlaceOpenNewParams = named("PlaceOpenNewParams", z.object({}));

export const PlaceOpenEarlierParams = named(
  "PlaceOpenEarlierParams",
  z.object({
    /** One of `earlier` in place.get. */
    id: EarlierID,
  }),
);

export const PlaceForgetEarlierParams = named(
  "PlaceForgetEarlierParams",
  z.object({
    /** One of `earlier` in place.get. */
    id: EarlierID,
  }),
);

export const PlaceForgetEarlierResult = named("PlaceForgetEarlierResult", z.object({}));

export const PlaceResult = named("PlaceResult", z.object({ place: LibraryPlace }));
