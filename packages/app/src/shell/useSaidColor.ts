// The offer of a color said in plain words. "Orange" is a fruit as well, so the search stays one for
// words: the row waits a moment, and Return takes it only after an arrow key went to it. Six digits
// after "#" are nothing but a color: their row is there at once, and taken.
import type { RGB24 } from "@squurl/api/types";
import { colorHex, type SaidColor } from "@squurl/data";
import { useEffect, useState } from "react";

/** How long a color stands in the words before it is offered: "red" is also the way to "redesign". */
const OFFER_AFTER_MS = 250;
const DECLINED = -1;

export interface SaidColorOffer {
  /** The color on offer now. */
  offered: SaidColor | null;
  /** Return takes it. */
  taken: boolean;
  /** No to the color in these words. */
  decline(): void;
  /** An arrow key went to the row, or left it. */
  move(to: boolean): void;
}

export function useSaidColor(words: string, said: SaidColor | null): SaidColorOffer {
  const color = said?.color;
  const [offer, setOffer] = useState<RGB24 | null>(null);
  const [moved, setMoved] = useState<{ words: string; to: boolean } | null>(null);
  useEffect(() => {
    if (color === undefined) return;
    const t = setTimeout(() => setOffer((o) => o ?? color), OFFER_AFTER_MS);
    return () => {
      clearTimeout(t);
      setOffer(null);
    };
  }, [color]);
  const isHex = said !== null && said.name === colorHex(said.color);
  const isOffered = said !== null && (offer === said.color || (isHex && offer === null));
  return {
    offered: isOffered ? said : null,
    taken: moved?.words === words ? moved.to : isHex,
    decline: () => setOffer(DECLINED),
    move(to) {
      if (color === undefined) return;
      setOffer(color);
      setMoved({ words, to });
    },
  };
}
