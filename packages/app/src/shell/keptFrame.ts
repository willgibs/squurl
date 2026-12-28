// Keep Frame: the frame that is seen becomes a picture of its own in the library, in the video's own
// size and colors, not as large as it stands on the screen.

import type { Item } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { type FramePicture, keepFrame, LIMITS } from "@squurl/data";
import { duplicateTitles } from "./addedWords.ts";
import { cleanName, itemName } from "./labels.ts";
import { errorText } from "./messages.ts";
import { moment } from "./playback.ts";
import type { Toast } from "./useUndoLog.ts";

/** A color space wider than a page's own, by what a video's frame says its colors are. */
const WIDE = new Set(["smpte432", "bt2020"]);

function isWide(el: HTMLVideoElement | HTMLCanvasElement): boolean {
  if (!(el instanceof HTMLVideoElement) || typeof VideoFrame === "undefined") return false;
  try {
    const frame = new VideoFrame(el);
    const { primaries } = frame.colorSpace;
    frame.close();
    return WIDE.has(primaries ?? "");
  } catch {
    return false;
  }
}

const encoded = (c: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob | null>((done) => c.toBlob(done, type, quality));

/** What `el` shows as a picture: a PNG, or a JPEG where that is more than one item may have. */
async function pictureOf(el: HTMLVideoElement | HTMLCanvasElement): Promise<Blob | null> {
  let c: HTMLCanvasElement;
  if (el instanceof HTMLVideoElement) {
    c = document.createElement("canvas");
    c.width = el.videoWidth;
    c.height = el.videoHeight;
    c.getContext("2d", isWide(el) ? { colorSpace: "display-p3" } : {})?.drawImage(el, 0, 0);
  } else c = el;
  const png = await encoded(c, "image/png");
  if (png && Math.ceil(png.size / 3) * 4 <= LIMITS.base64Chars) return png;
  return encoded(c, "image/jpeg", 0.95);
}

/** Its title and its file's name: the video's, and the moment. */
export function frameNames(item: Item, at: number): { title: string; fileName: string } {
  const name = cleanName(itemName(item), 200) || "Video";
  const time = moment(at);
  const file = (item.fileName ?? name).replace(/\.[a-z0-9]{2,5}$/i, "") || name;
  // Finder shows a colon in a name as a slash.
  return { title: `${name}, ${time}`, fileName: `${file} ${time.replaceAll(":", ".")}` };
}

/** Keeps the frame of `item` that `el` shows, `at` seconds into it, and says so with its Undo. */
export async function keepShown(
  client: CoreClient,
  item: Item,
  el: HTMLVideoElement | HTMLCanvasElement,
  at: number,
  toast: Toast,
): Promise<void> {
  try {
    const blob = await pictureOf(el);
    if (!blob) throw new Error("it could not be drawn");
    const mime: FramePicture["mime"] = blob.type === "image/png" ? "image/png" : "image/jpeg";
    const { title, fileName } = frameNames(item, at);
    const kept = await keepFrame(client, item, {
      bytes: new Uint8Array(await blob.arrayBuffer()),
      mime,
      title,
      fileName: `${fileName}.${mime === "image/png" ? "png" : "jpg"}`,
    });
    if (kept.status === "added")
      toast(
        `Kept the frame at ${moment(at)}${kept.into ? ` in ${kept.into.name}` : ""}`,
        kept.undo,
      );
    else for (const said of duplicateTitles([{ ...kept, name: "This frame" }], [])) toast(said);
  } catch (error) {
    toast(`Could not keep the frame: ${errorText(error)}`);
  }
}
