import { App } from "@squurl/app";
import { createMockCore } from "@squurl/core-mock";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";

// The bridge transport replaces the mock once the shell lane lands it.
const client = createMockCore();
const root = document.getElementById("root");
if (!root) throw new Error("missing #root");

createRoot(root).render(
  <StrictMode>
    <App client={client} />
  </StrictMode>,
);
