import type { ItemID } from "@squurl/api/types";
import { useCallback, useEffect, useRef } from "react";

/**
 * Plays or pauses the videos among the pictures, all at once: none sets out before every one of them
 * can. Answers with what each `<video>` is handed to as it comes and goes.
 */
export function usePlayTogether(
  plays: boolean,
): (id: ItemID, video: HTMLVideoElement | null) => void {
  const videos = useRef(new Map<ItemID, HTMLVideoElement>());
  useEffect(() => {
    const all = [...videos.current.values()];
    if (!plays) {
      for (const v of all) v.pause();
      return;
    }
    let off = false;
    const ready = all.map(
      (v) =>
        new Promise<void>((done) => {
          if (v.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA || v.error) done();
          v.addEventListener("canplay", () => done(), { once: true });
          v.addEventListener("error", () => done(), { once: true });
        }),
    );
    void Promise.all(ready).then(() => {
      if (!off) for (const v of all) void v.play().catch(() => {});
    });
    return () => {
      off = true;
    };
  }, [plays]);
  return useCallback((id, video) => {
    if (video) videos.current.set(id, video);
    else videos.current.delete(id);
  }, []);
}
