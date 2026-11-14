// A consent prompt (the pairing panel) owns the window while it is up. Menus and popovers sit on
// a higher layer than dialogs (`--sq-layer-popup` over `--sq-layer-modal`), so one left open
// would float over the panel and stay clickable beside it: these close as the panel appears.
import { useEffect } from "react";
import { modalPanelOpen } from "../shell/messages.ts";

/** While `open`, calls `close` as soon as a consent panel is on screen. */
export function useCloseForConsent(open: boolean, close: () => void): void {
  useEffect(() => {
    if (!open) return;
    if (modalPanelOpen()) {
      close();
      return;
    }
    const watch = new MutationObserver(() => {
      if (modalPanelOpen()) close();
    });
    watch.observe(document.body, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [open, close]);
}
