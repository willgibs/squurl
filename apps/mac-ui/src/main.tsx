import { App } from "@squurl/app";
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
  }
}

/** The address the shell gives that page (`BoardPainter`). */
const BOARD_PICTURE = "#board-picture";

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");

if (location.hash === BOARD_PICTURE) {
  // The page the shell draws a board's picture in: no interface, no bridge, only the board.
  window.squurlPicture = import("./picture.ts");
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
