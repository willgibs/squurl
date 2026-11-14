import "./zod-jitless.ts";
import { App } from "@squurl/app";
import "@squurl/app/styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { type Boot, boot } from "./hosts.ts";

declare global {
  interface Window {
    /** Test hook: the host the interface booted with. */
    __squurlBoot?: Boot;
  }
}

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");

void boot().then((b) => {
  window.__squurlBoot = b;
  createRoot(root).render(
    <StrictMode>
      <App client={b.client} host={b.host} library={{ countInbox: (b.items ?? 0) <= 5000 }} />
    </StrictMode>,
  );
});
