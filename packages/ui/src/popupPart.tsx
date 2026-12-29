// The code of what opens over the window, as one part (./popups.ts): the menus, the popovers, the
// hints and the toasts, with most of Base UI. The first screen shows none of them. What it does
// show, the buttons that open them, is Base UI's own trigger from the first frame on, so no button
// is ever replaced; its popup joins it when the code is here (Base UI's detached triggers). What
// was asked for before that is kept, and opens then: a menu or a popover in `usePopupRoot`, a hint
// in Tooltip.tsx, a toast in its manager.
import { type ReactElement, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useToastRoom } from "./components/toastRoom.ts";
import { lazyPart } from "./lazy.ts";

export type Popups = typeof import("./popups.ts");

export const popupPart = lazyPart<Popups>(() => import("./popups.ts"));

/**
 * The part once fetched, else null. Unlike `usePart` it fetches nothing, and draws whoever calls it
 * again when the part lands: triggers stand in the window by the dozen from its first frame.
 */
export function usePopups(): Popups | null {
  return useSyncExternalStore(popupPart.subscribe, popupPart.ready, popupPart.ready);
}

/**
 * In a toast's place while what was asked for cannot be fetched: the words of a toast that waits,
 * or that a menu did not open. `usePart` goes on asking.
 */
export function PopupLate({ words }: { words?: string }): ReactElement {
  const room = useToastRoom();
  return createPortal(
    <div className="sq-toast-viewport" style={room}>
      <div className="sq-glass sq-toast" data-shape="capsule" role="alert">
        <p className="sq-toast-title" style={{ paddingInlineEnd: 12 }}>
          {words ?? "This could not be opened. Squurl is trying again."}
        </p>
      </div>
    </div>,
    document.body,
  );
}
