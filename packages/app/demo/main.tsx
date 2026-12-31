// Grid demo and test bed. Neutral chrome; no visual decisions here.
// Query parameters: n (items), cols (2-8), latency (ms per call), maxh (scroll
// height cap, to exercise scaled scrolling), reduced=1, gate (px/ms, 0 = off).
import { type ReactElement, StrictMode, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "../src/grid/grid.css";
import {
  type FocusMorphHandle,
  FocusMorphLayer,
  type GridHandle,
  MasonryGrid,
  neighbor,
  type Selection,
} from "../src/grid/index.ts";
import type { DemoApi } from "./api.ts";
import { FrameProbe, nextFrame, scriptedScroll, wait } from "./probe.ts";
import { type DemoRecord, DemoSource } from "./source.ts";

const params = new URLSearchParams(location.search);
const num = (k: string, d: number) => {
  const v = params.get(k);
  return v === null || v === "" || Number.isNaN(Number(v)) ? d : Number(v);
};
const N = num("n", 50_000);
const gate = num("gate", 4);
const maxh = params.has("maxh") ? num("maxh", 30_000_000) : undefined;
const reduced = params.get("reduced") === "1" ? true : undefined;

const probe = new FrameProbe();

function Demo(): ReactElement {
  const [cols, setCols] = useState(num("cols", 5));
  const [latency, setLatency] = useState(num("latency", 0));
  const [source, setSource] = useState(() => new DemoSource(N, num("latency", 0)));
  const [progress, setProgress] = useState({ loaded: 0, total: N });
  const [selected, setSelected] = useState(0);
  const [focused, setFocused] = useState<string | null>(null);
  const [drags, setDrags] = useState(0);
  const grid = useRef<GridHandle<string, DemoRecord>>(null);
  const morph = useRef<FocusMorphHandle<string>>(null);
  const options = useMemo(
    () => ({
      fastScrollPxPerMs: gate > 0 ? gate : Number.POSITIVE_INFINITY,
      ...(maxh !== undefined ? { maxScrollHeight: maxh } : {}),
    }),
    [],
  );

  useEffect(() => {
    source.latencyMs = latency;
  }, [source, latency]);

  const thumbOf = (id: string): string => {
    const ctl = grid.current?.controller;
    const rec = ctl?.records?.get(id);
    return rec?.thumb ?? "";
  };

  const open = (id: string) => morph.current?.open(id, thumbOf(id));

  // Focused view keys: Escape or Space closes, arrows move between items.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const m = morph.current;
      const ctl = grid.current?.controller;
      if (!m || !ctl || m.openId === null) return;
      const dirs: Record<string, "up" | "down" | "left" | "right"> = {
        ArrowUp: "up",
        ArrowDown: "down",
        ArrowLeft: "left",
        ArrowRight: "right",
      };
      const dir = dirs[e.key];
      if (e.key === "Escape" || e.key === " " || e.key === "Enter") m.close();
      else if (dir) {
        const idx = neighbor(ctl.layout, ctl.rows.indexOf(m.openId), dir);
        const id = ctl.rows.idAt(idx);
        ctl.setFocus(idx);
        m.go(id, thumbOf(id));
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  });

  // Test and probe hooks.
  useEffect(() => {
    const ctl = grid.current?.controller;
    if (ctl) ctl.probe = probe.addWork;
    const api: DemoApi = {
      get ctl() {
        return grid.current?.controller;
      },
      get handle() {
        return grid.current;
      },
      get morph() {
        return morph.current;
      },
      get source() {
        return source;
      },
      drags: () => drags,
      neighbor: (idx, dir) => {
        const c = grid.current?.controller;
        return c ? neighbor(c.layout, idx, dir) : -1;
      },
      setColumns: setCols,
      setLatency,
      reload: (lat?: number) => {
        if (lat !== undefined) setLatency(lat);
        setSource(new DemoSource(N, lat ?? latency));
      },
      async ready(): Promise<void> {
        for (;;) {
          const c = grid.current?.controller;
          if (c && !c.loading && c.layout.count === N && c.records?.size) return;
          await wait(20);
        }
      },
      async scroll(pxPerSec: number, ms: number) {
        const el = document.querySelector<HTMLElement>(".sq-grid");
        if (!el) throw new Error("no grid");
        probe.start();
        await scriptedScroll(el, pxPerSec, ms);
        return probe.stop();
      },
      async morphScenario() {
        const c = grid.current?.controller;
        const m = morph.current;
        if (!c || !m) throw new Error("not ready");
        const pick = () => c.rows.idAt(c.firstOnScreen());
        probe.start();
        for (let k = 0; k < 3; k++) {
          open(pick());
          await wait(600);
          m.close();
          await wait(600);
        }
        // Reversals mid-flight.
        open(pick());
        await wait(120);
        m.close();
        await wait(100);
        const [leaving] = c.hidden;
        if (m.openId === null && leaving !== undefined) m.open(leaving, thumbOf(leaving));
        await wait(600);
        // Navigate while focused, then close onto a card that may need revealing.
        for (let k = 0; k < 3; k++) {
          const id = m.openId;
          if (id === null) break;
          const next = c.rows.idAt(neighbor(c.layout, c.rows.indexOf(id), "down"));
          m.go(next, thumbOf(next));
          await wait(200);
        }
        m.close();
        await wait(800);
        const stats = probe.stop();
        await nextFrame();
        return { ...stats, settled: c.pinCount === 0 && c.hidden.size === 0 && !m.busy };
      },
    };
    window.__grid = api;
  });

  return (
    <div className="demo">
      <header className="demo-bar">
        <label>
          Columns {cols}
          <input
            type="range"
            min={2}
            max={8}
            value={cols}
            data-testid="columns"
            onChange={(e) => setCols(Number(e.currentTarget.value))}
          />
        </label>
        <label>
          Latency {latency} ms
          <input
            type="range"
            min={0}
            max={1000}
            step={20}
            value={latency}
            data-testid="latency"
            onChange={(e) => setLatency(Number(e.currentTarget.value))}
          />
        </label>
        <button type="button" onClick={() => setSource(new DemoSource(N, latency))}>
          Re-query
        </button>
        <output data-testid="status">
          {progress.loaded.toLocaleString()} / {progress.total.toLocaleString()} laid out ·{" "}
          <span data-testid="selected">{selected}</span> selected · focus {focused ?? "none"} ·{" "}
          <span data-testid="drags">{drags}</span> drags
        </output>
      </header>
      <MasonryGrid<string, DemoRecord>
        ref={grid}
        className="demo-grid"
        source={source}
        columns={cols}
        options={options}
        {...(reduced !== undefined ? { reducedMotion: reduced } : {})}
        imageOf={(r) => r.thumb}
        labelOf={(r, id) => r?.title ?? id}
        onProgress={(loaded, total) => setProgress({ loaded, total })}
        onSelectionChange={(s: Selection<string>) =>
          setSelected(s.size(grid.current?.controller.layout.count ?? N))
        }
        onFocusChange={setFocused}
        onOpen={open}
        onItemDragStart={() => {
          setDrags((d) => d + 1);
          return undefined;
        }}
      />
      <FocusMorphLayer<string>
        ref={morph}
        host={() => grid.current?.morphHost() ?? null}
        {...(reduced !== undefined ? { reducedMotion: reduced } : {})}
        onDismiss={() => morph.current?.close()}
      />
    </div>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
createRoot(root).render(
  <StrictMode>
    <Demo />
  </StrictMode>,
);
