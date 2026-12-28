// Asks the core about a picture that is not saved. Until its search ends, this window alone holds
// what was given: the core keeps nothing of it, and a copy that the app made of it, for a picture that
// came with no file of its own, goes with the search.
import type { GivenPicture, PicturePreview } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { type IngestFile, LIMITS, type PictureCondition, toBase64 } from "@squurl/data";
import type { HostFiles } from "../host.ts";
import { errorText } from "../shell/messages.ts";
import type { Incoming } from "../shell/useIntake.tsx";
import { NOT_THERE, type NotAsked, noPicture, ONE_AT_A_TIME, TOO_LARGE } from "./words.ts";

/** The picture of a search, for as long as that search stands. */
export interface Held {
  /** Its chip's. */
  readonly id: string;
  /** It, to be saved after all. */
  readonly incoming: Incoming;
  /** Nothing of it is needed any more, once `after` is over: a save may still be reading it. */
  release(after: Promise<unknown>): void;
}

export type Answer = { chip: PictureCondition; held: Held } | { not: NotAsked };

export interface Asking {
  client: CoreClient;
  /** The host's own answer, asked for as the picture came; else what the page read. */
  named: Promise<HostFiles> | null;
  files: readonly IngestFile[];
}

export async function askAbout({ client, named, files }: Asking, id: string): Promise<Answer> {
  let host: HostFiles | null = null;
  const drop = (not: NotAsked): Answer => {
    host?.done?.();
    return { not };
  };
  try {
    host = named && (await named);
    const picture = host ? fromHost(host) : await fromPage(files);
    if ("title" in picture) return drop(picture);
    const got = await client.call("items.likePicture", { picture, limit: 1 });
    if (!got.look || !got.preview) return drop(noPicture(nameOf(host, files)));
    const src = URL.createObjectURL(pictured(got.preview));
    const { done: _, ...kept } = host ?? { paths: [] };
    return {
      chip: { type: "picture", id, look: got.look, src },
      held: {
        id,
        incoming: host ? { native: async () => kept } : { files },
        release(after) {
          URL.revokeObjectURL(src);
          void after.catch(() => {}).then(() => host?.done?.());
        },
      },
    };
  } catch (e) {
    return drop({ title: `Could not look for the picture: ${errorText(e)}` });
  }
}

const nameOf = (host: HostFiles | null, files: readonly IngestFile[]): string | undefined =>
  host ? host.paths[0]?.split("/").pop() : files[0]?.name;

function fromHost(host: HostFiles): GivenPicture | NotAsked {
  const [path, ...more] = host.paths;
  if (more.length > 0) return ONE_AT_A_TIME;
  if (path === undefined) return host.missing ? NOT_THERE : noPicture(undefined);
  const none = [host.folders, host.collections, host.unsupported];
  if (none.some((paths) => paths?.includes(path))) return noPicture(nameOf(host, []));
  return { kind: "file", path };
}

async function fromPage(files: readonly IngestFile[]): Promise<GivenPicture | NotAsked> {
  const [file, ...more] = files;
  if (more.length > 0) return ONE_AT_A_TIME;
  if (!file) return noPicture(undefined);
  if (Math.ceil(file.size / 3) * 4 > LIMITS.base64Chars) return TOO_LARGE;
  return { kind: "data", base64: toBase64(new Uint8Array(await file.arrayBuffer())) };
}

const pictured = ({ base64, mime }: PicturePreview): Blob =>
  new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: mime });
