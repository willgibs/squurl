// The demo's test and probe hooks, exposed as window.__grid.
import type { Direction, FocusMorphHandle, GridController, GridHandle } from "../src/grid/index.ts";
import type { FrameStats } from "./probe.ts";
import type { DemoRecord, DemoSource } from "./source.ts";

export interface DemoApi {
  readonly ctl: GridController<string, DemoRecord> | undefined;
  readonly handle: GridHandle<string, DemoRecord> | null;
  readonly morph: FocusMorphHandle<string> | null;
  readonly source: DemoSource;
  drags(): number;
  /** The layout's spatial neighbour of an index. */
  neighbor(idx: number, dir: Direction): number;
  setColumns(n: number): void;
  setLatency(ms: number): void;
  reload(latency?: number): void;
  /** Resolves when every page is laid out and the first records arrived. */
  ready(): Promise<void>;
  /** Scripted scroll at px/s for ms, with the frame probe running. */
  scroll(pxPerSec: number, ms: number): Promise<FrameStats>;
  /** Morph cycles, reversals and navigation, with the frame probe running. */
  morphScenario(): Promise<FrameStats & { settled: boolean }>;
}

declare global {
  interface Window {
    __grid: DemoApi;
  }
}
