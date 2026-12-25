import { App, type Leaving } from "@squurl/app";
import "@squurl/app/styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { type Boot, boot } from "./hosts.ts";

declare global {
  interface Window {
    /** Test hook: the host the interface booted with. */
    __squurlBoot?: Boot;
    /** What the shell calls to have a board laid out for its picture (BRIDGE.md). */
    squurlPicture?: Promise<typeof import("./picture.ts")>;
    /** What the shell calls before the library closes (BRIDGE.md, "Leaving"). */
    squurlLeave?: Leaving["leave"];
  }
}

/** The address the shell gives that page (`BoardPainter`). */
const BOARD_PICTURE = "#board-picture";

/** And the one for the panel over another app (`AnyAppController`). */
const ANY_APP = "#any-app";

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");

if (location.hash === BOARD_PICTURE) {
  // The page the shell draws a board's picture in: no interface, no bridge, only the board.
  window.squurlPicture = import("./picture.ts");
} else if (location.hash === ANY_APP) {
  void import("./anyApp.tsx").then((m) => m.showPanel(root));
} else {
  void boot().then((b) => {
    window.__squurlBoot = b;
    createRoot(root).render(
      <StrictMode>
        <App client={b.client} host={b.host} library={{ countInbox: (b.items ?? 0) <= 5000 }} />
      </StrictMode>,
    );
  });
}
