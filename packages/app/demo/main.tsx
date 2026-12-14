// Grid demo and test bed. Neutral chrome; no visual decisions here.
// Query parameters: n (items), cols (2-8), latency (ms per call), maxh (scroll
// height cap, to exercise scaled scrolling), reduced=1, gate (px/ms, 0 = off).
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Demo } from "./Demo.tsx";

const params = new URLSearchParams(location.search);
const num = (k: string, d: number) => {
  const v = params.get(k);
  return v === null || v === "" || Number.isNaN(Number(v)) ? d : Number(v);
};

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
createRoot(root).render(
  <StrictMode>
    <Demo
      n={num("n", 50_000)}
      cols={num("cols", 5)}
      latency={num("latency", 0)}
      gate={num("gate", 4)}
      {...(params.has("maxh") ? { maxh: num("maxh", 30_000_000) } : {})}
      {...(params.get("reduced") === "1" ? { reduced: true } : {})}
    />
  </StrictMode>,
);
