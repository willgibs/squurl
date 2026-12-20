// The release facts the site is built from, read at build time only. Two files at the
// repository's root feed them, and other readers take them from there too (the app's About list,
// the update feed's notes): nothing imports this module from outside apps/site.
//
// - release/release.json: null until the first release, then the newest version's facts.
// - release/changes.json: every version, newest first, with the sentences of What's new.
//
// SQUURL_RELEASE_FILE replaces release.json for a test build (apps/site/README.md).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const SITE = fileURLToPath(new URL("../../", import.meta.url));
const ROOT = resolve(SITE, "../..");

/** A version as people say it ("1.0", "1.0.1", "1.1"): shown and used in ids exactly as written. */
const Version = z.string().regex(/^\d{1,4}(\.\d{1,4}){1,2}$/);

/** A sentence a person reads: no control, format (direction, invisible) or private-use
 *  characters, no space at either end, and short enough to stay a sentence. */
const Sentence = z
  .string()
  .min(1)
  .max(300)
  .regex(/^[^\p{C}\s](?:[^\p{C}]*[^\p{C}\s])?$/u);

/** A calendar day, "YYYY-MM-DD". */
const Day = z.iso.date();

export const ReleaseSchema = z.strictObject({
  version: Version,
  date: Day,
  /** The disk image's size in bytes. */
  size: z.number().int().positive(),
  /** The disk image's address; the download button links straight to it. */
  url: z
    .url({ protocol: /^https$/ })
    .max(2048)
    .refine((url) => new URL(url).href === url, {
      message: "write the address as a browser would",
    }),
  /** Whether `/install.sh` exists ("Prefer Terminal?" appears only then). */
  installScript: z.boolean(),
});
export type Release = z.infer<typeof ReleaseSchema>;

export const ReleaseFileSchema = ReleaseSchema.nullable();

export const ChangeSchema = z.strictObject({
  version: Version,
  date: Day.nullable(),
  changes: z.array(Sentence).min(1),
});
export type Change = z.infer<typeof ChangeSchema>;

export const ChangesFileSchema = z
  .array(ChangeSchema)
  .min(1)
  .refine((list) => new Set(list.map((c) => c.version)).size === list.length, {
    message: "a version is listed twice",
  });

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** The release file the build uses: SQUURL_RELEASE_FILE (relative to apps/site) or the root's. */
export function releasePath(env = process.env.SQUURL_RELEASE_FILE): string {
  return env ? resolve(SITE, env) : resolve(ROOT, "release/release.json");
}

export const CHANGES_PATH = resolve(ROOT, "release/changes.json");

export function readRelease(path = releasePath()): Release | null {
  return ReleaseFileSchema.parse(readJson(path));
}

export function readChanges(path = CHANGES_PATH): Change[] {
  return ChangesFileSchema.parse(readJson(path));
}

/** The versions that are out, newest first: the released one and those before it. Notes for a
 *  version are written before it ships, so the newest entry is not always one people can have. */
export function shippedChanges(changes: Change[], release: Release | null): Change[] {
  if (!release) return [];
  const newest = changes.findIndex((c) => c.version === release.version);
  if (newest < 0) throw new Error(`release/changes.json has no entry for ${release.version}`);
  return changes.slice(newest);
}

/** Whole megabytes, decimal: 24117248 bytes is "24 MB". */
export function formatSize(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1_000_000))} MB`;
}

/** "2026-12-15" is "December 15, 2026". */
export function formatDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}
