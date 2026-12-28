// Getting files in: dropped, pasted or picked files become `items.add` data inputs, sent in as
// few calls as the contract allows (200 inputs and 32 MiB per request, about 20 MB per file). All of
// one drop's calls are one batch, so one Undo takes them back together.

import type {
  ActivityID,
  AddDataInput,
  AddInput,
  ApiError,
  BatchID,
  CollectionID,
  CollectionRef,
  ItemID,
  ItemsAddResult,
  UndoTarget,
} from "@squurl/api/types";
import { type CoreClient, newBatchId } from "@squurl/core-client";
import { chunk, LIMITS } from "./limits.ts";
import { undoOf } from "./undo.ts";

/** What the shell hands in: a `File` satisfies it. */
export interface IngestFile {
  readonly name: string;
  readonly type: string;
  readonly size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface AddReport {
  /** What each became, in the order they were given; null for one that was not saved. */
  ids: (ItemID | null)[];
  added: ItemID[];
  duplicates: { id: ItemID; name: string; trashed: boolean; hidden: boolean }[];
  /**
   * Refused before sending (too large, no picture, video or PDF, could not be read: a folder, or a
   * file that moved) or by the core.
   */
  failed: {
    name: string;
    /** `collection`: a collection saved as one file, which this Squurl does not open. */
    reason: "too_large" | "unsupported" | "unreadable" | "refused" | "collection";
    message?: string;
  }[];
  /** The activities it wrote, in the order they happened. */
  activityIds: ActivityID[];
  /** What takes the whole add back in one call; absent when nothing was written. */
  undo?: UndoTarget;
  /** Duplicates that are in the collection now; absent without one. */
  filed?: number;
  /** The collection that everything went to: the one that was named, or that takes new items. */
  into?: CollectionRef;
}

/** An address to save, with the name a drag gave it. */
export interface IngestLink {
  readonly url: string;
  readonly title?: string | undefined;
}

/** Where a drop is going, and what it came with. */
export interface AddOptions {
  /** Also put every new item, and every duplicate not in the Trash, into this collection. */
  collectionId?: CollectionID | undefined;
  /** The address the files came from (a picture dragged out of a browser). */
  source?: IngestLink | null | undefined;
  /** The action this add is a part of, when there is more to it. */
  batchId?: BatchID | undefined;
}

const newReport = (given: number): AddReport => ({
  ids: Array.from({ length: given }, () => null),
  added: [],
  duplicates: [],
  failed: [],
  activityIds: [],
});

/** For the endings that a browser may have no type for. */
const EXT_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  avif: "image/avif",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  pdf: "application/pdf",
};

/**
 * The media type of a file that a browser read, as it names it, or by the ending where it names
 * none; null for one that is no picture, video or PDF. The Mac app never asks: there the shell looks
 * at the bytes (`addPaths`).
 */
export function mediaType(file: Pick<IngestFile, "name" | "type">): string | null {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const mime = file.type || EXT_MIME[ext] || "";
  return /^(image|video)\/|^application\/pdf$/.test(mime) ? mime : null;
}

/** Base64 of bytes, in slices so a 20 MB file does not overflow the argument list. */
export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

/** Whether a name says that the file is a collection saved as one ("Smart ring.squurl"). */
const namesCollection = (name: string): boolean => /\.squurl$/i.test(name);

/** An input the core refused; it knows a collection by its bytes too (`details.reason`). */
const refused = (name: string, error: ApiError): AddReport["failed"][number] => ({
  name,
  reason: error.details?.reason === "collection_file" ? "collection" : "refused",
  message: error.message,
});

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Bytes of envelope and keys around the inputs; generous, so a batch never meets the limit. */
const OVERHEAD = 64 * 1024;
const PER_INPUT = 1024;

export interface AddFilesOptions extends AddOptions {
  /** Called with each input as it is sent (hosts that show media before the core does). */
  onInput?(input: AddDataInput, file: IngestFile): void;
}

export interface AddPathsOptions extends AddOptions {
  /** Those of the paths that the host found to be collections saved as a file. */
  collections?: readonly string[] | undefined;
  /** Those that the host found to be no picture, video or PDF. */
  unsupported?: readonly string[] | undefined;
}

const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/**
 * Adds files by absolute path (`items.add` file inputs), for a host that knows where the files are
 * (the Mac app): the core copies them, so no bytes pass through the page. The host has looked at
 * them and says which the window does not take; no name is judged here. Only the app and the CLI may
 * add by path. Never throws for one bad file; see the report.
 */
export async function addPaths(
  client: CoreClient,
  paths: readonly string[],
  options: AddPathsOptions = {},
): Promise<AddReport> {
  const report = newReport(paths.length);
  const batchId = options.batchId ?? newBatchId();
  const media: { path: string; at: number }[] = [];
  const collections = new Set(options.collections);
  const unsupported = new Set(options.unsupported);
  for (const [at, path] of paths.entries()) {
    if (namesCollection(path) || collections.has(path))
      report.failed.push({ name: baseName(path), reason: "collection" });
    else if (unsupported.has(path))
      report.failed.push({ name: baseName(path), reason: "unsupported" });
    else media.push({ path, at });
  }
  for (const group of chunk(media, LIMITS.addInputs)) {
    try {
      const inputs = group.map(({ path }) => ({
        kind: "file" as const,
        path,
        ...sourceOf(options),
      }));
      const res = await client.call("items.add", { inputs, ...into(options) }, { batchId });
      if (res.activityId) report.activityIds.push(res.activityId);
      placed(report, res);
      for (const o of res.outcomes) {
        const given = group[o.index];
        const name = baseName(given?.path ?? "");
        if (given && o.status !== "failed") report.ids[given.at] = o.id;
        if (o.status === "added") report.added.push(o.id);
        else if (o.status === "duplicate") {
          report.duplicates.push({ id: o.id, name, trashed: o.trashed, hidden: o.hidden });
        } else report.failed.push(refused(name, o.error));
      }
    } catch (error) {
      for (const { path } of group) {
        report.failed.push({ name: baseName(path), reason: "refused", message: messageOf(error) });
      }
    }
  }
  return finish(client, report, batchId, options.collectionId);
}

/** Adds media files to the library. Never throws for one bad file; see the report. */
export async function addFiles(
  client: CoreClient,
  files: readonly IngestFile[],
  options: AddFilesOptions = {},
): Promise<AddReport> {
  const report = newReport(files.length);
  const batchId = options.batchId ?? newBatchId();
  let batch: { input: AddDataInput; file: IngestFile; at: number }[] = [];
  let bytes = OVERHEAD;

  const send = async () => {
    if (batch.length === 0) return;
    const sent = batch;
    batch = [];
    bytes = OVERHEAD;
    try {
      const inputs = sent.map((b) => b.input);
      const res = await client.call("items.add", { inputs, ...into(options) }, { batchId });
      if (res.activityId) report.activityIds.push(res.activityId);
      placed(report, res);
      for (const o of res.outcomes) {
        const given = sent[o.index];
        const name = given?.file.name ?? "";
        if (given && o.status !== "failed") report.ids[given.at] = o.id;
        if (o.status === "added") report.added.push(o.id);
        else if (o.status === "duplicate") {
          report.duplicates.push({ id: o.id, name, trashed: o.trashed, hidden: o.hidden });
        } else report.failed.push(refused(name, o.error));
      }
    } catch (error) {
      for (const b of sent) {
        report.failed.push({ name: b.file.name, reason: "refused", message: messageOf(error) });
      }
    }
  };

  for (const [at, file] of files.entries()) {
    const mime = mediaType(file);
    if (namesCollection(file.name)) {
      report.failed.push({ name: file.name, reason: "collection" });
      continue;
    }
    if (!mime) {
      report.failed.push({ name: file.name, reason: "unsupported" });
      continue;
    }
    // Base64 is 4/3 of the bytes; refuse before reading what the core would refuse anyway.
    if (Math.ceil(file.size / 3) * 4 > LIMITS.base64Chars) {
      report.failed.push({ name: file.name, reason: "too_large" });
      continue;
    }
    let base64: string;
    try {
      base64 = toBase64(new Uint8Array(await file.arrayBuffer()));
    } catch (error) {
      report.failed.push({ name: file.name, reason: "unreadable", message: messageOf(error) });
      continue;
    }
    const input: AddDataInput = {
      kind: "data",
      mime,
      base64,
      ...(file.name ? { fileName: file.name.slice(0, 255) } : {}),
      ...sourceOf(options),
    };
    const size = base64.length + PER_INPUT + (input.fileName?.length ?? 0) * 3;
    if (batch.length >= LIMITS.addInputs || bytes + size > LIMITS.requestBytes) await send();
    batch.push({ input, file, at });
    bytes += size;
    options.onInput?.(input, file);
  }
  await send();
  return finish(client, report, batchId, options.collectionId);
}

/**
 * Saves addresses as links (`items.add` url inputs with the core's default, `link`: nothing is
 * fetched), 200 to a call. A duplicate is named by its title, else its address.
 */
export async function addLinks(
  client: CoreClient,
  links: readonly IngestLink[],
  options: Pick<AddOptions, "collectionId" | "batchId"> = {},
): Promise<AddReport> {
  const report = newReport(links.length);
  const batchId = options.batchId ?? newBatchId();
  for (const group of chunk([...links.entries()], LIMITS.addInputs)) {
    const name = (l: IngestLink | undefined) => l?.title || l?.url || "";
    try {
      const inputs: AddInput[] = group.map(([, l]) => ({
        kind: "url",
        url: l.url,
        ...(l.title ? { title: l.title } : {}),
      }));
      const res = await client.call("items.add", { inputs, ...into(options) }, { batchId });
      if (res.activityId) report.activityIds.push(res.activityId);
      placed(report, res);
      for (const o of res.outcomes) {
        const [at, link] = group[o.index] ?? [];
        const n = name(link);
        if (at !== undefined && o.status !== "failed") report.ids[at] = o.id;
        if (o.status === "added") report.added.push(o.id);
        else if (o.status === "duplicate") {
          report.duplicates.push({ id: o.id, name: n, trashed: o.trashed, hidden: o.hidden });
        } else report.failed.push({ name: n, reason: "refused", message: o.error.message });
      }
    } catch (error) {
      for (const [, l] of group) {
        report.failed.push({ name: name(l), reason: "refused", message: messageOf(error) });
      }
    }
  }
  return finish(client, report, batchId, options.collectionId);
}

/** Notes where an add put things: without a collection of its own, the core says which took them. */
function placed(report: AddReport, { collection, outcomes }: ItemsAddResult): void {
  if (!collection) return;
  report.into = collection;
  report.filed ??= 0;
  for (const o of outcomes)
    if (o.status === "duplicate" && (o.filed || o.collectionIds?.includes(collection.id)))
      report.filed++;
}

const into = (o: AddOptions) => (o.collectionId ? { collectionId: o.collectionId } : {});

const sourceOf = (o: AddOptions) =>
  o.source
    ? { sourceUrl: o.source.url, ...(o.source.title ? { sourceTitle: o.source.title } : {}) }
    : {};

/** The report once its duplicates are filed, with the one Undo of all that was written. */
async function finish(
  client: CoreClient,
  report: AddReport,
  batchId: BatchID,
  collectionId: CollectionID | undefined,
): Promise<AddReport> {
  if (collectionId) await fileDuplicates(client, report, batchId, collectionId);
  return { ...report, ...undoOf(batchId, report.activityIds) };
}

/**
 * Neither core puts a duplicate into the call's collection, so the duplicates not in the Trash
 * are filed by `collections.addItems` (its activity joins the report's, for one Undo). A failed
 * filing leaves them unfiled; `filed` counts the ones that were.
 */
async function fileDuplicates(
  client: CoreClient,
  report: AddReport,
  batchId: BatchID,
  collectionId: CollectionID,
): Promise<void> {
  report.filed = 0;
  const ids = report.duplicates.filter((d) => !d.trashed).map((d) => d.id);
  for (const part of chunk(ids, LIMITS.ids)) {
    try {
      const params = { id: collectionId, itemIds: part };
      const res = await client.call("collections.addItems", params, { batchId });
      if (res.activityId) report.activityIds.push(res.activityId);
      report.filed += part.length - res.missing.length;
    } catch {
      // Left unfiled: the duplicate line says they are already in the library.
    }
  }
}
