/**
 * The window a board stands in, for the stories: the app's own glass, wired to the view the way
 * the app will be. It is not the app's: step 3 of the plan builds that.
 */

import { AgentCapsule, Button, Divider, Glass, Icon, IconButton, ToolbarActions } from "@squurl/ui";
import {
  AlignLeft,
  AlignStartVertical,
  Bold,
  Bot,
  ChevronDown,
  ChevronLeft,
  Crop,
  Frame,
  Layers2,
  LayoutDashboard,
  type LucideIcon,
  Maximize2,
  Minus,
  MousePointer2,
  MoveUpRight,
  Palette,
  Plus,
  RotateCcw,
  Share,
  SquareMinus,
  Type,
  X,
} from "lucide-react";
import { type CSSProperties, type ReactElement, type ReactNode, useSyncExternalStore } from "react";
import type { Tool } from "../stage.ts";
import type { BoardView } from "../view.ts";
import { itemOf, sample } from "./samples.ts";
import "./window.css";

const TOOLS: [Tool, LucideIcon, string][] = [
  ["select", MousePointer2, "Select (V)"],
  ["text", Type, "Text (T)"],
  ["arrow", MoveUpRight, "Arrow (L)"],
  ["frame", Frame, "Frame (F)"],
  ["color", Palette, "Color (C)"],
];
const SIZES = ["s", "m", "l", "xl"] as const;

export interface WindowProps {
  view: BoardView;
  name: string;
  /** Who is at work, for the agent's capsule. */
  agent?: string;
  /** The library's panel beside the board. */
  library?: readonly string[];
  tidy?(layout: "rows" | "columns" | "grid"): void;
}

export function WindowControls({ view, name, agent, library, tidy }: WindowProps): ReactElement {
  const state = useSyncExternalStore(view.subscribe, () => view.state);
  const right = library ? 392 : 28;
  const middle = library ? "calc((100% - 392px) / 2)" : "50%";
  return (
    <div className="bw" data-board-keep="">
      <i className="bw-lights" aria-hidden="true">
        <b />
        <b />
        <b />
      </i>
      <Glass className="bw-cap" style={{ left: 84 }}>
        <IconButton label="All boards">
          <Icon icon={ChevronLeft} />
        </IconButton>
        <span className="bw-name">
          {name}
          <Icon icon={ChevronDown} size={14} />
        </span>
      </Glass>
      <div className="bw-ends" style={{ right }}>
        <Glass className="bw-cap">
          <IconButton label="Zoom out" onClick={() => view.zoomStep(-1)}>
            <Icon icon={Minus} />
          </IconButton>
          <span className="bw-zoom">{Math.round(state.zoom * 100)}%</span>
          <IconButton label="Zoom in" onClick={() => view.zoomStep(1)}>
            <Icon icon={Plus} />
          </IconButton>
        </Glass>
        {agent && (
          <AgentCapsule onPause={() => {}}>
            <span className="bw-agent">
              <Icon icon={Bot} />
              {agent} is arranging
            </span>
          </AgentCapsule>
        )}
        <ToolbarActions>
          {!agent && (
            <IconButton label="Agents">
              <Icon icon={Bot} />
            </IconButton>
          )}
          <IconButton label="Share">
            <Icon icon={Share} />
          </IconButton>
          {!library && (
            <>
              <Divider />
              <Button variant="ink" icon={<Icon icon={Plus} />}>
                Add
              </Button>
            </>
          )}
        </ToolbarActions>
      </div>
      <div className="bw-foot" style={{ left: middle }}>
        <Bar view={view} {...(tidy ? { tidy } : {})} />
      </div>
      {library && <Library view={view} ids={library} />}
    </div>
  );
}

function BarButton(p: {
  on?: boolean;
  label: string;
  icon: LucideIcon;
  act?(): void;
}): ReactElement {
  return (
    <IconButton label={p.label} aria-pressed={p.on} data-on={p.on || undefined} onClick={p.act}>
      <Icon icon={p.icon} />
    </IconButton>
  );
}

function Bar({ view, tidy }: Pick<WindowProps, "view" | "tidy">): ReactElement {
  const state = useSyncExternalStore(view.subscribe, () => view.state);
  const { engine } = view;
  const chosen = useSyncExternalStore(
    (fn) => engine.subscribe(fn),
    () => engine.selection,
  );
  const doc = useSyncExternalStore(
    (fn) => engine.subscribe(fn),
    () => engine.doc,
  );
  const things = [...chosen].flatMap((id) => doc.get(id) ?? []);
  const [only] = things;
  const bar = (children: ReactNode) => <Glass className="bw-bar">{children}</Glass>;
  if (state.tool !== "select" || (things.length === 0 && !state.editing)) {
    return bar(
      TOOLS.map(([tool, icon, label]) => (
        <button
          key={tool}
          type="button"
          className="bw-tool"
          aria-label={label}
          data-on={state.tool === tool || undefined}
          onClick={() => view.setTool(tool)}
        >
          <Icon icon={icon} />
        </button>
      )),
    );
  }
  if (state.editing || (things.length === 1 && only?.text)) {
    const { words } = state;
    const next = { sans: "serif", serif: "mono", mono: "sans" } as const;
    return bar(
      <>
        <Button variant="quiet" data-on="" onClick={() => view.style({ face: next[words.face] })}>
          <span className={`bw-face bw-face--${words.face}`}>
            {{ sans: "Sans", serif: "Serif", mono: "Mono" }[words.face]}
          </span>
          <Icon icon={ChevronDown} size={14} />
        </Button>
        <Divider />
        {SIZES.map((size) => (
          <button
            key={size}
            type="button"
            className="bw-size"
            data-on={words.size === size || undefined}
            onClick={() => view.style({ size })}
          >
            {size.toUpperCase()}
          </button>
        ))}
        <Divider />
        <BarButton
          label="Bold"
          icon={Bold}
          on={words.bold}
          act={() => view.style({ bold: !words.bold })}
        />
        <BarButton label="Alignment" icon={AlignLeft} act={() => view.style({ align: "center" })} />
        <IconButton label="Color" onClick={() => view.style({ muted: !words.muted })}>
          <i
            className="bw-ink"
            data-muted={words.muted || undefined}
            style={{ background: words.color }}
          />
        </IconButton>
        <Divider />
        <BarButton label="Remove" icon={SquareMinus} act={() => view.remove()} />
      </>,
    );
  }
  const item = things.length === 1 && only ? doc.itemOf(only) : undefined;
  const count = (
    <>
      <span className="bw-count">{things.length} selected</span>
      <IconButton label="Clear" size={28} onClick={() => engine.select([])}>
        <Icon icon={X} size={14} />
      </IconButton>
      <Divider />
    </>
  );
  const remove = (
    <Button variant="quiet" icon={<Icon icon={SquareMinus} />} onClick={() => view.remove()}>
      Remove
    </Button>
  );
  if (item?.trashedAt) {
    return bar(
      <>
        {count}
        <Button variant="quiet" icon={<Icon icon={RotateCcw} />}>
          Restore
        </Button>
        {remove}
      </>,
    );
  }
  return bar(
    <>
      {count}
      {things.length > 1 ? (
        <>
          <Button
            variant="quiet"
            icon={<Icon icon={LayoutDashboard} />}
            onClick={() => tidy?.("rows")}
          >
            Tidy Up
          </Button>
          <BarButton label="Align" icon={AlignStartVertical} act={() => view.align("left")} />
          <Button
            variant="quiet"
            icon={<Icon icon={Frame} />}
            onClick={() => view.frameSelection()}
          >
            Frame
          </Button>
        </>
      ) : (
        <>
          <Button variant="quiet" icon={<Icon icon={Crop} />} onClick={() => view.startCrop()}>
            Crop
          </Button>
          <Button
            variant="quiet"
            icon={<Icon icon={Palette} />}
            onClick={() => {
              if (item && only) {
                const own = sample(item.id).palette.slice(0, 5);
                view.addColors(
                  own.map((c) => c.color),
                  only.id,
                );
              }
            }}
          >
            Colors
          </Button>
        </>
      )}
      <Divider />
      <BarButton label="Bring to front" icon={Layers2} act={() => view.order("front")} />
      {things.length === 1 && <BarButton label="Open" icon={Maximize2} />}
      {remove}
    </>,
  );
}

function Library({ view, ids }: { view: BoardView; ids: readonly string[] }): ReactElement {
  const columns: string[][] = [[], [], []];
  const high = [0, 0, 0];
  for (const id of ids) {
    const at = high.indexOf(Math.min(...high));
    columns[at]?.push(id);
    high[at] = (high[at] ?? 0) + sample(id).height / sample(id).width;
  }
  const drag = (id: string) => (down: React.PointerEvent<HTMLImageElement>) => {
    down.preventDefault();
    const things = [itemOf(id)];
    const el = down.currentTarget;
    const over = (e: PointerEvent) => {
      const r = view.root.getBoundingClientRect();
      el.style.opacity = "0.3";
      if (e.clientX < r.right - 392) view.carry(things, e);
      else view.cancelCarry();
    };
    const end = () => {
      el.style.opacity = "";
      view.dropCarried();
      window.removeEventListener("pointermove", over);
    };
    window.addEventListener("pointermove", over);
    window.addEventListener("pointerup", end, { once: true });
  };
  return (
    <Glass className="bw-library" shape="float">
      <div className="bw-search">Search the library</div>
      <div className="bw-columns">
        {columns.map((column) => (
          <div key={column[0]}>
            {column.map((id) => (
              <img
                key={id}
                src={`/samples/grid/${id}.webp`}
                alt={sample(id).title}
                data-sample={id}
                draggable={false}
                style={
                  { aspectRatio: `${sample(id).width} / ${sample(id).height}` } as CSSProperties
                }
                onPointerDown={drag(id)}
              />
            ))}
          </div>
        ))}
      </div>
    </Glass>
  );
}

/** "In the Trash, 23 days left", as the app's cards say it, and the mark of a missing file. */
export function markOf(kind: "trash" | "missing"): HTMLElement {
  const el = document.createElement("div");
  el.className = "sq-glass bw-mark";
  el.dataset.material = "chip";
  el.dataset.kind = kind;
  const path =
    kind === "trash"
      ? "M2.5 4h11M6 4V2.5h4V4M4 4l.6 9.5h6.8L12 4M6.6 6.5v4.5M9.4 6.5v4.5"
      : "M4 1.8h5.2L12 4.6v9.6H4zM6.4 7a1.6 1.6 0 1 1 2.3 1.6c-.5.3-.7.6-.7 1.1M8 11.7v.1";
  el.innerHTML = `<svg viewBox="0 0 16 16" width="14" height="14"><path d="${path}"/></svg>`;
  if (kind === "trash") el.append("In the Trash, 23 days left");
  return el;
}
