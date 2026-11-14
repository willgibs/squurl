import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useRef } from "react";
import "../canvas.css";
import { CanvasEngine } from "../engine.ts";
import type { Viewport } from "../geometry.ts";
import type { BoardDoc, NodeId } from "../model.ts";
import { CanvasView } from "../view.ts";
import { rasterArt, svgArt } from "./art.ts";
import { largeBoard, sampleBoard } from "./boards.ts";

export default { title: "Canvas/Board" } satisfies Meta;
type Story = StoryObj;

/** A scripted state reached through real DOM events, so the screenshot shows it mid-gesture. */
type Demo = "snapping" | "marquee" | "keyboard" | "resize";

interface Props {
  board: () => BoardDoc;
  viewport?: Viewport | "fit";
  select?: NodeId[];
  demo?: Demo;
  /** Raster images and a frame probe, for the performance board. */
  perf?: boolean;
}

/** What the interaction tests and the performance probe read; stories only. */
export interface CanvasTestHooks {
  engine: CanvasEngine;
  view: CanvasView;
  frames: number[];
}

declare global {
  interface Window {
    __canvas?: CanvasTestHooks;
  }
}

function BoardStory({ board, viewport = { x: 0, y: 0, zoom: 1 }, select, demo, perf }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    host.dataset.settling = "";
    let view: CanvasView | undefined;
    let cancelled = false;
    let blobs: Map<number, string> | undefined;
    const doc = board();
    (async () => {
      if (perf) blobs = await rasterArt(Object.keys(doc.nodes).length);
      if (cancelled) return;
      const engine = new CanvasEngine(doc);
      const frames: number[] = [];
      let n = 0;
      view = new CanvasView(host, {
        engine,
        label: "Spring identity",
        viewport,
        newId: () => `new-${++n}`,
        image: (itemId) => {
          const i = Number(itemId.slice(5));
          const art = svgArt(i);
          return { src: blobs?.get(i) ?? art.src, placeholder: art.placeholder, title: art.title };
        },
        ...(perf ? { onFrame: (ms: number) => frames.push(ms) } : {}),
      });
      if (select) engine.select(select);
      window.__canvas = { engine, view, frames };
      if (demo) await runDemo(view, demo);
      await settled(view.root);
      if (!cancelled) delete host.dataset.settling;
    })();
    return () => {
      cancelled = true;
      view?.destroy();
      if (blobs) for (const url of blobs.values()) URL.revokeObjectURL(url);
    };
  }, [board, viewport, select, demo, perf]);
  return <div ref={ref} style={{ position: "fixed", inset: 0 }} />;
}

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** Resolves once every node is mounted and every mounted image has loaded (or failed). */
async function settled(root: HTMLElement): Promise<void> {
  for (let i = 0; i < 600; i++) {
    await nextFrame();
    const imgs = [...root.querySelectorAll("img")];
    if (!("mounting" in root.dataset) && imgs.every((img) => img.complete)) break;
  }
  await nextFrame();
}

function centreOf(el: Element): { clientX: number; clientY: number } {
  const r = el.getBoundingClientRect();
  return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
}

function pointer(type: string, at: { clientX: number; clientY: number }, extra = {}) {
  return new PointerEvent(type, {
    ...at,
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
    button: 0,
    buttons: type === "pointerup" ? 0 : 1,
    bubbles: true,
    cancelable: true,
    ...extra,
  });
}

async function runDemo(view: CanvasView, demo: Demo): Promise<void> {
  const root = view.root;
  const node = (id: string) => root.querySelector(`[data-node-id="${id}"]`) as Element;
  await nextFrame();
  if (demo === "keyboard") {
    root.focus();
    for (let i = 0; i < 3; i++) {
      root.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    }
    await nextFrame();
    return;
  }
  if (demo === "snapping") {
    // Drag the tile up until its top meets the facade's top: the guide shows, nothing is saved.
    const start = centreOf(node("tile"));
    node("tile").dispatchEvent(pointer("pointerdown", start));
    for (const dy of [-10, -30, -38]) {
      root.dispatchEvent(
        pointer("pointermove", { clientX: start.clientX, clientY: start.clientY + dy }),
      );
      await nextFrame();
    }
    return;
  }
  if (demo === "resize") {
    // Pull the top-right handle up into clear space: from the bottom-right, the facade grew
    // under the tile and over the "Loose references" note, which read as a rendering fault.
    const handle = root.querySelector('[data-handle="ne"]') as Element;
    const at = centreOf(handle);
    handle.dispatchEvent(pointer("pointerdown", at));
    root.dispatchEvent(
      pointer("pointermove", { clientX: at.clientX + 12, clientY: at.clientY - 12 }),
    );
    await nextFrame();
    await nextFrame();
    return;
  }
  // Marquee from empty space across the loose items.
  const r = root.getBoundingClientRect();
  const from = { clientX: r.left + 1240, clientY: r.top + 700 };
  root.dispatchEvent(pointer("pointerdown", from));
  root.dispatchEvent(pointer("pointermove", { clientX: r.left + 1000, clientY: r.top + 400 }));
  await nextFrame();
  await nextFrame();
}

const sample = () => sampleBoard();
const large = () => largeBoard(300);
const medium = () => largeBoard(120);

/** The reference layout at 100%: a frame with items and text, loose items beside it. */
export const Sample: Story = {
  tags: ["snap-wide"],
  parameters: { layout: "fullscreen" },
  render: () => <BoardStory board={sample} />,
};

/** One image selected: ring, corner handles and its size. */
export const Selected: Story = {
  tags: ["snap-wide"],
  parameters: { layout: "fullscreen" },
  render: () => <BoardStory board={sample} select={["sign"]} />,
};

/** Several nodes selected, including a frame and text. */
export const MultipleSelected: Story = {
  tags: ["snap-wide"],
  parameters: { layout: "fullscreen" },
  render: () => <BoardStory board={sample} select={["frame", "sign", "note"]} />,
};

/** Mid-drag, snapped to another item's edge, with the guide line. */
export const Snapping: Story = {
  tags: ["snap-wide"],
  parameters: { layout: "fullscreen" },
  render: () => <BoardStory board={sample} select={["tile"]} demo="snapping" />,
};

/** Mid-resize from the top-right handle; the image keeps its ratio. */
export const Resizing: Story = {
  tags: ["snap-wide"],
  parameters: { layout: "fullscreen" },
  render: () => <BoardStory board={sample} select={["facade"]} demo="resize" />,
};

/** A marquee being dragged across the loose items. */
export const Marquee: Story = {
  tags: ["snap-wide"],
  parameters: { layout: "fullscreen" },
  render: () => <BoardStory board={sample} demo="marquee" />,
};

/** Keyboard focus moved with Tab: the focused node has the focus halo. */
export const KeyboardFocus: Story = {
  tags: ["snap-wide"],
  parameters: { layout: "fullscreen" },
  render: () => <BoardStory board={sample} demo="keyboard" />,
};

/** 120 images at 25%: the dot grid steps up as it zooms out. */
export const ZoomedOut: Story = {
  tags: ["snap-wide"],
  parameters: { layout: "fullscreen" },
  render: () => <BoardStory board={medium} viewport={{ x: 60, y: 90, zoom: 0.25 }} />,
};

/** 300 raster images and four frames, with a frame probe; for performance measurement. */
export const Large: Story = {
  tags: ["no-snap"],
  parameters: { layout: "fullscreen" },
  render: () => <BoardStory board={large} viewport="fit" perf />,
};

/** The sample for interaction tests: not in the screenshot matrix. */
export const Playground: Story = {
  tags: ["no-snap"],
  parameters: { layout: "fullscreen" },
  render: () => <BoardStory board={sample} />,
};
