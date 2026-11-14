// Getting files in: dropped, pasted or picked files become `items.add` data inputs, sent in as
// few calls as the contract allows (200 inputs and 32 MiB per request, about 20 MB per file).
import type { ActivityID, AddDataInput, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { chunk, LIMITS } from "./limits.ts";

/** What the shell hands in: a `File` satisfies it. */
export interface IngestFile {
  readonly name: string;
  readonly type: string;
  readonly size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface AddReport {
  added: ItemID[];
  duplicates: { id: ItemID; name: string; trashed: boolean; hidden: boolean }[];
  /**
   * Refused before sending (too large, not an image or video, could not be read: a folder, or a
   * file that moved) or by the core.
   */
  failed: {
    name: string;
    reason: "too_large" | "unsupported" | "unreadable" | "refused";
    message?: string;
  }[];
  activityIds: ActivityID[];
}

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
};

/** The file's media type, from the browser or its extension; null when it is not media. */
export function mediaType(file: Pick<IngestFile, "name" | "type">): string | null {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const mime = file.type || EXT_MIME[ext] || "";
  return mime.startsWith("image/") || mime.startsWith("video/") ? mime : null;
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

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Bytes of envelope and keys around the inputs; generous, so a batch never meets the limit. */
const OVERHEAD = 64 * 1024;
const PER_INPUT = 1024;

export interface AddFilesOptions {
  /** Called with each input as it is sent (hosts that show media before the core does). */
  onInput?(input: AddDataInput, file: IngestFile): void;
}

const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/**
 * Adds media files by absolute path (`items.add` file inputs), for a host that knows where the
 * files are (the Mac app): the core copies them, so no bytes pass through the page. Only the app
 * and the CLI may add by path. Never throws for one bad file; see the report.
 */
export async function addPaths(client: CoreClient, paths: readonly string[]): Promise<AddReport> {
  const report: AddReport = { added: [], duplicates: [], failed: [], activityIds: [] };
  const media: string[] = [];
  for (const path of paths) {
    if (mediaType({ name: baseName(path), type: "" })) media.push(path);
    else report.failed.push({ name: baseName(path), reason: "unsupported" });
  }
  for (const group of chunk(media, LIMITS.addInputs)) {
    try {
      const res = await client.call("items.add", {
        inputs: group.map((path) => ({ kind: "file" as const, path })),
      });
      if (res.activityId) report.activityIds.push(res.activityId);
      for (const o of res.outcomes) {
        const name = baseName(group[o.index] ?? "");
        if (o.status === "added") report.added.push(o.id);
        else if (o.status === "duplicate") {
          report.duplicates.push({ id: o.id, name, trashed: o.trashed, hidden: o.hidden });
        } else report.failed.push({ name, reason: "refused", message: o.error.message });
      }
    } catch (error) {
      for (const path of group) {
        report.failed.push({ name: baseName(path), reason: "refused", message: messageOf(error) });
      }
    }
  }
  return report;
}

/** Adds media files to the library. Never throws for one bad file; see the report. */
export async function addFiles(
  client: CoreClient,
  files: readonly IngestFile[],
  options: AddFilesOptions = {},
): Promise<AddReport> {
  const report: AddReport = { added: [], duplicates: [], failed: [], activityIds: [] };
  let batch: { input: AddDataInput; file: IngestFile }[] = [];
  let bytes = OVERHEAD;

  const send = async () => {
    if (batch.length === 0) return;
    const sent = batch;
    batch = [];
    bytes = OVERHEAD;
    try {
      const res = await client.call("items.add", { inputs: sent.map((b) => b.input) });
      if (res.activityId) report.activityIds.push(res.activityId);
      for (const o of res.outcomes) {
        const name = sent[o.index]?.file.name ?? "";
        if (o.status === "added") report.added.push(o.id);
        else if (o.status === "duplicate") {
          report.duplicates.push({ id: o.id, name, trashed: o.trashed, hidden: o.hidden });
        } else report.failed.push({ name, reason: "refused", message: o.error.message });
      }
    } catch (error) {
      for (const b of sent) {
        report.failed.push({ name: b.file.name, reason: "refused", message: messageOf(error) });
      }
    }
  };

  for (const file of files) {
    const mime = mediaType(file);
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
    };
    const size = base64.length + PER_INPUT + (input.fileName?.length ?? 0) * 3;
    if (batch.length >= LIMITS.addInputs || bytes + size > LIMITS.requestBytes) await send();
    batch.push({ input, file });
    bytes += size;
    options.onInput?.(input, file);
  }
  await send();
  return report;
}
