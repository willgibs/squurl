// The Inbox: spool entries that could not be imported (docs/protocols/inbox-spool.md). Answered by
// the app-level service; only the interface can see or touch them.
import { z } from "zod";
import { ApiError } from "./envelope.ts";
import { ClientID, Timestamp } from "./primitives.ts";
import { named } from "./registry.ts";

/** A spool entry's id, which is also its folder name. */
export const InboxEntryID = named(
  "InboxEntryID",
  z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$/),
  { description: "A spool entry's id and folder name." },
);

export const InboxSource = named("InboxSource", z.enum(["extension", "phone"]), {
  description:
    "Who wrote the entry: the browser extension (local root) or the phone (iCloud root).",
});

export const InboxFailedInput = named(
  "InboxFailedInput",
  z.object({ index: z.int().nonnegative(), error: ApiError }),
  { description: "One input of the entry's command that failed, by its position." },
);

export const InboxFailedEntry = named(
  "InboxFailedEntry",
  z.object({
    id: InboxEntryID,
    source: InboxSource,
    /** The writing app, for display only, such as Google Chrome. */
    sourceApp: z.string().max(120).optional(),
    /** When the entry was written. */
    createdAt: Timestamp,
    /** When it moved to failed/; it is deleted 30 days later. */
    failedAt: Timestamp,
    /**
     * Why: incomplete, bad_entry, wrong_root, not_paired, too_large, inputs_failed, or the API
     * error code when the core refused the whole command (INVALID, NOT_FOUND). Open-ended, so a
     * newer importer can add reasons.
     */
    reason: z.string().regex(/^[A-Za-z][A-Za-z_]{0,63}$/),
    /** Written by the app for a person. */
    message: z.string().max(2000),
    /** For inputs_failed: the inputs that failed. Empty otherwise. */
    inputs: z.array(InboxFailedInput).max(200),
  }),
);

export const InboxFailedParams = named("InboxFailedParams", z.object({}));

export const InboxFailedResult = named(
  "InboxFailedResult",
  z.object({
    /** Newest first, at most the 1000 newest. */
    entries: z.array(InboxFailedEntry).max(1000),
  }),
);

export const InboxEntryParams = named("InboxEntryParams", z.object({ id: InboxEntryID }), {
  description: "One failed entry. Fails with NOT_FOUND when failed/ has no entry with this id.",
});

export const InboxRetryResult = named(
  "InboxRetryResult",
  z.object({
    /** The entry is back in new/ and imports on the next scan. */
    status: z.literal("queued"),
  }),
);

export const InboxDiscardResult = named("InboxDiscardResult", z.object({}));

// Folders Squurl watches, and the iPhone's folder (README "Folders Squurl watches";
// docs/protocols/inbox-spool.md "Watch folders"). A setting of this Mac, kept by the app-level
// service, never in the library; only the app may read or change the list.

/**
 * The names a watched folder takes, lower case and without the dot: the eleven kinds of file a
 * drop on the window takes, then the three forms of a file that holds one web address (`webloc`,
 * `url`, and `txt` at most 4,096 bytes of UTF-8 whose whole content, trimmed, is one http or https
 * address). Any other name is skipped without a word.
 */
export const WATCHED_EXTENSIONS = [
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "heic",
  "avif",
  "svg",
  "mp4",
  "mov",
  "webm",
  "webloc",
  "url",
  "txt",
] as const;

/** The most folders of kind `folder` the list holds; the iPhone's entry is beside them. */
export const MAX_WATCHED_FOLDERS = 16;

export const WatchedFolderID = named(
  "WatchedFolderID",
  z.string().regex(/^wf_[0-7][0-9A-HJKMNP-TV-Z]{25}$/),
  { description: 'A folder Squurl watches: "wf_" and a 26-character ULID.' },
);

export const WatchedFolderAfter = named("WatchedFolderAfter", z.enum(["leave", "trash"]), {
  description:
    "What happens to a file once the library holds its copy: leave keeps it where it is; trash moves it to the Mac's Trash, never when adding it failed. The iPhone's folder is always trash.",
});

export const WatchedFolderKind = named("WatchedFolderKind", z.enum(["folder", "phone"]), {
  description: "folder: a folder the person chose. phone: the iPhone's folder in iCloud Drive.",
});

export const WatchedFolderState = named(
  "WatchedFolderState",
  z.enum(["watching", "missing", "denied"]),
  {
    description:
      "watching: Squurl adds what appears in it. missing: the folder is not there (moved, deleted, its disk or iCloud Drive gone). denied: macOS does not let Squurl read it.",
  },
);

export const WatchedFolder = named(
  "WatchedFolder",
  z.object({
    id: WatchedFolderID,
    /** The folder's absolute path. */
    path: z.string().min(1).max(1024),
    /**
     * For a person: the path with the home folder written as `~`; for the iPhone's entry, the
     * words "iCloud Drive/Shortcuts/Squurl".
     */
    displayPath: z.string().min(1).max(1024),
    /** The last part of the path. */
    name: z.string().min(1).max(255),
    after: WatchedFolderAfter,
    kind: WatchedFolderKind,
    state: WatchedFolderState,
    /** When something last arrived from it. Absent until the first arrival. */
    lastArrivedAt: Timestamp.optional(),
    /** How many files it has added, counting a file already in the library. */
    added: z.int().nonnegative(),
    /** True for the folder the Mac saves screenshots in. */
    screenshots: z.boolean(),
    /** The folder's own client (kind `phone`, setup `watch_folder` or `iphone`), which adds. */
    clientId: ClientID,
  }),
  {
    description:
      "A folder Squurl watches: only its top level, and only what appears after it was added (including what appeared while Squurl was closed).",
  },
);

export const ICloudDrive = named("ICloudDrive", z.enum(["on", "off"]), {
  description:
    "Whether iCloud Drive's Shortcuts folder is on this Mac, which the iPhone's saves need.",
});

export const InboxFoldersParams = named("InboxFoldersParams", z.object({}));

export const InboxFoldersResult = named(
  "InboxFoldersResult",
  z.object({
    /** In the order they were added, the iPhone's entry last. */
    folders: z.array(WatchedFolder).max(MAX_WATCHED_FOLDERS + 1),
    iCloudDrive: ICloudDrive,
  }),
);

export const InboxAddFolderParams = named(
  "InboxAddFolderParams",
  z.object({
    /** Default folder. phone sets up the iPhone's folder: no path, and after absent or trash. */
    kind: WatchedFolderKind.optional(),
    /** An absolute path; required for kind folder. */
    path: z.string().min(1).max(1024).optional(),
    /** Default leave. */
    after: WatchedFolderAfter.optional(),
  }),
);

export const InboxUpdateFolderParams = named(
  "InboxUpdateFolderParams",
  z.object({
    id: WatchedFolderID,
    after: WatchedFolderAfter.optional(),
    /** A new place: checked as inbox.addFolder checks a path; what is already there is not added. */
    path: z.string().min(1).max(1024).optional(),
  }),
);

export const InboxFolderParams = named("InboxFolderParams", z.object({ id: WatchedFolderID }));

export const InboxFolderResult = named("InboxFolderResult", z.object({ folder: WatchedFolder }));
