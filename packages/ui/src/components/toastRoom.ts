// Where something stands that toasts are to keep clear of: the player's bar in an opened video. It is
// told to the toasts' own region and never set on the page's body, though CSS alone could then do it.
// WebKit keeps the style of every element under one whose custom properties change, anew for each
// change and until a style sheet does: two on the body cost 2 MB for each video that was opened.
import { type CSSProperties, useSyncExternalStore } from "react";

let room:
  | { readonly low: number; readonly high: number; readonly style: CSSProperties }
  | undefined;
const listeners = new Set<() => void>();

/** Says where its lower and its upper edge are, in px from the window's foot; null once it is gone. */
export function keepToastsClear(of: { low: number; high: number } | null): void {
  if (room?.low === of?.low && room?.high === of?.high) return;
  const style = of && { "--focus-bar-low": `${of.low}px`, "--focus-bar-high": `${of.high}px` };
  room = of ? { ...of, style: style as CSSProperties } : undefined;
  for (const fn of listeners) fn();
}

export const toastRoom = {
  get: (): CSSProperties | undefined => room?.style,
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};

/** What the toasts' region says of it to its style sheet. */
export const useToastRoom = (): CSSProperties | undefined =>
  useSyncExternalStore(toastRoom.subscribe, toastRoom.get, toastRoom.get);
