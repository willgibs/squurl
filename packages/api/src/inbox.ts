// The Inbox: spool entries that could not be imported (docs/protocols/inbox-spool.md). Answered by
// the app-level service; only the interface can see or touch them.
import { z } from "zod";
import { ApiError } from "./envelope.ts";
import { Timestamp } from "./primitives.ts";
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
