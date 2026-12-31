// The grid mounted as the grid demo mounts it (packages/app/demo/main.tsx): MasonryGrid and the
// focus morph over the demo's own source of 50,000 items, the focused view's keys, and the demo's
// test and probe hooks on window.__grid. The demo's `source.ts`, `api.ts` and `probe.ts` are
// imported, not copied; its controls bar is left out (the tests drive window.__grid). The grid's
// interaction tests run against it (tests/interaction/grid.spec.ts). No baseline: a test bed.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, StrictMode, useEffect, useMemo, useRef, useState } from "react";
import type { DemoApi } from "../../../../packages/app/demo/api.ts";
import {
  FrameProbe,
  nextFrame,
  scriptedScroll,
  wait,
} from "../../../../packages/app/demo/probe.ts";
import { type DemoRecord, DemoSource } from "../../../../packages/app/demo/source.ts";
import "../../../../packages/app/src/grid/grid.css";
import {
  type FocusMorphHandle,
  FocusMorphLayer,
  type GridHandle,
  MasonryGrid,
  neighbor,
} from "../../../../packages/app/src/grid/index.ts";

/** The demo's address parameters: cols (2-8), latency (ms per call), maxh (the scroll height
 * cap, to exercise scaled scrolling) and reduced (the reducedMotion prop). */
interface GridDemoProps {
  cols?: number;
  latency?: number;
  maxh?: number;
  reduced?: boolean;
}

const N = 50_000;
const GATE = 4;
const probe = new FrameProbe();

function GridDemo({
  cols: firstCols = 5,
  latency: firstLatency = 0,
  maxh,
  reduced,
}: GridDemoProps) {
  const [cols, setCols] = useState(firstCols);
  const [latency, setLatency] = useState(firstLatency);
  const [source, setSource] = useState(() => new DemoSource(N, firstLatency));
  const [drags, setDrags] = useState(0);
  const grid = useRef<GridHandle<string, DemoRecord>>(null);
  const morph = useRef<FocusMorphHandle<string>>(null);
  const options = useMemo(
    () => ({ fastScrollPxPerMs: GATE, ...(maxh !== undefined ? { maxScrollHeight: maxh } : {}) }),
    [maxh],
  );

  useEffect(() => {
    source.latencyMs = latency;
  }, [source, latency]);

  const thumbOf = (id: string): string => grid.current?.controller.records?.get(id)?.thumb ?? "";
  const open = (id: string) => morph.current?.open(id, thumbOf(id));

  // Focused view keys: Escape, Space or Enter closes, arrows move between items.
  useEffect(() => {
    const dirs: Record<string, "up" | "down" | "left" | "right"> = {
      ArrowUp: "up",
      ArrowDown: "down",
      ArrowLeft: "left",
      ArrowRight: "right",
    };
    const onKey = (e: KeyboardEvent) => {
      const m = morph.current;
      const ctl = grid.current?.controller;
      if (!m || !ctl || m.openId === null) return;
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

  // Test and probe hooks, as the demo sets them.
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
      async ready() {
        for (;;) {
          const c = grid.current?.controller;
          if (c && !c.loading && c.layout.count === N && c.records?.size) return;
          await wait(20);
        }
      },
      async scroll(pxPerSec, ms) {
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

  const motion = reduced !== undefined ? { reducedMotion: reduced } : {};
  return (
    <div style={{ position: "fixed", inset: 0, display: "flex", flexDirection: "column" }}>
      <MasonryGrid<string, DemoRecord>
        ref={grid}
        style={{ flex: 1, minHeight: 0 }}
        source={source}
        columns={cols}
        options={options}
        {...motion}
        imageOf={(r) => r.thumb}
        labelOf={(r, id) => r?.title ?? id}
        onOpen={open}
        onItemDragStart={() => {
          setDrags((d) => d + 1);
          return undefined;
        }}
      />
      <FocusMorphLayer<string>
        ref={morph}
        host={() => grid.current?.morphHost() ?? null}
        {...motion}
        onDismiss={() => morph.current?.close()}
      />
    </div>
  );
}

function Mounted(props: GridDemoProps): ReactElement {
  return (
    <StrictMode>
      <GridDemo {...props} />
    </StrictMode>
  );
}

export default {
  title: "App/Grid demo",
  component: Mounted,
  parameters: { layout: "fullscreen" },
  tags: ["no-snap"],
} satisfies Meta<typeof Mounted>;
type Story = StoryObj<typeof Mounted>;

/** 50,000 items in five columns (the demo's address with no parameters). */
export const Default: Story = { args: {} };

/** Two columns under a scroll height cap of 2,000,000 px (`?cols=2&maxh=2000000`). */
export const Capped: Story = { args: { cols: 2, maxh: 2_000_000 } };

/** The reducedMotion prop, without the media query (`?reduced=1`). */
export const ReducedProp: Story = { args: { reduced: true } };

/** Pages that arrive after 300 ms (`?latency=300`). */
export const Latency300: Story = { args: { latency: 300 } };
