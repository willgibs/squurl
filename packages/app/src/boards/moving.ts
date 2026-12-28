// A video or an animated picture that moves in its place on a board, over its still and cut as that
// is, without a sound. All of a stop do while a board is presented; on a board that is worked on, only
// the one the pointer rests on (underPointer.ts).
import type { BoardCrop } from "@squurl/api/types";
import { placeCrop } from "@squurl/canvas";
import { release, startPicture, startVideo } from "../alive.ts";
import { stillMotion } from "../collections/stillMotion.ts";

/** So many at once at most: each has a decoder of its own. */
const MOST = 12;
/** How long the still takes to come back. */
const LEAVE_MS = 240;

export interface Moving {
  readonly src: string;
  place(crop: BoardCrop | undefined): void;
  stop(): void;
}

let now = 0;

/** Null where it cannot move: too many do, or the person asked for less motion. */
export function movingIn(
  el: HTMLElement,
  src: string,
  mime: string,
  video: boolean,
): Moving | null {
  if (now >= MOST || stillMotion()) return null;
  const media = video ? document.createElement("video") : new Image();
  if (media instanceof HTMLVideoElement && mime && media.canPlayType(mime) === "") return null;
  now += 1;
  let on = true;
  media.className = "sq-picture sq-board-moving";
  media.setAttribute("aria-hidden", "true");
  const show = () => {
    if (on) media.dataset.loaded = "";
  };
  const stop = () => {
    if (!on) return;
    on = false;
    now -= 1;
    delete media.dataset.loaded;
    setTimeout(() => release(media), LEAVE_MS);
  };
  // A file that is gone, or one the Mac cannot play, stays the still it is.
  media.addEventListener("error", stop);
  if (media instanceof HTMLVideoElement) {
    el.append(media);
    startVideo(media, src, () => on, show, stop);
  } else
    startPicture(
      media,
      src,
      () => el.append(media),
      () => on,
      show,
      stop,
    );
  return { src, place: (crop) => placeCrop(media, crop), stop };
}
