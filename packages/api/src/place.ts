// Where the library is (contract 1.1.0), what became of its disk, and opening another. A thing of
// this Mac and of the app alone, answered by the app-level service, also while no library is open.
// Nobody else hears a disk's name or a path from here.
import { z } from "zod";
import { EarlierID, Timestamp } from "./primitives.ts";
import { named } from "./registry.ts";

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
    /** The one left last comes first. Absent while there is none. */
    earlier: z.array(EarlierLibrary).optional(),
  }),
);

export const PlaceAboutParams = named(
  "PlaceAboutParams",
  z.object({
    /** The absolute path of a library. */
    path: z.string().min(1).max(1024),
  }),
);

export const PlaceAboutResult = named(
  "PlaceAboutResult",
  z.object({
    /** Its path, with the person's home folder written as `~`. */
    displayPath: Name,
    disk: PlaceDisk.optional(),
    /**
     * When something in it was last changed, as its last close noted it. After a bad end, when its
     * database was last written. Absent when neither is known.
     */
    changedAt: Timestamp.optional(),
    /** It has the id of the library in place.get: it is a copy of it, or that one, moved by hand. */
    copy: z.boolean(),
    /** The same of the library in place.get. Absent while that is not at its place, or nothing was changed in it yet. */
    currentChangedAt: Timestamp.optional(),
    /** The library in place.get would be in `earlier` once this one is open. */
    currentRemembered: z.boolean(),
  }),
  { description: "A library that is not open, as far as its folder tells without opening it." },
);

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
