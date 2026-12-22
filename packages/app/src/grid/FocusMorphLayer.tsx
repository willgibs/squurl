// React wrapper for FocusMorph: renders the fixed overlay and exposes the
// morph through a ref. Focused-view chrome goes in `children`.
import {
  type FocusEvent,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";
import type { Rect } from "./layout.ts";
import { FocusMorph, type MorphHost, type MorphOptions } from "./morph.ts";

export interface FocusMorphHandle<Id> {
  /** `still` opens without the flight: a save that stands as a page has no picture to fly. */
  open(id: Id, src: string, fallback?: string, still?: boolean): void;
  close(): void;
  go(id: Id, src: string, fallback?: string, still?: boolean): void;
  /** The open save stands as a page from now on (its picture failed after it opened). */
  standStill(): void;
  readonly openId: Id | null;
  readonly busy: boolean;
  /** Moves keyboard focus into the layer (a modal dialog when `label` is set). */
  focus(): void;
  /** Shows the open image at `r` (zoomed or moved), gliding there if asked; null rests it. */
  setView(r: Rect | null, glide?: boolean): void;
  /** The open image element, for the stage's own attributes. */
  readonly image: HTMLImageElement | null;
}

export interface FocusMorphLayerProps<Id> {
  /** Usually `gridHandle.morphHost()`; read lazily on first use. */
  host: () => MorphHost<Id> | null;
  options?: Omit<MorphOptions, "reducedMotion">;
  reducedMotion?: boolean;
  /**
   * Names the open layer, which makes it a modal dialog for assistive technology. The host keeps
   * the rest of the page inert while it is open and moves focus in with the handle's `focus()`.
   */
  label?: string;
  /**
   * Whether the host has the layer open. Only an open, labelled layer is a dialog: closed, it
   * stays in the page (hidden, for the next flight) and must not count as a modal surface.
   */
  open?: boolean;
  /**
   * Something beside the layer is in use while it is open (the rail): then it is a named part of
   * the page, not a dialog, and Tab goes on past it.
   */
  beside?: boolean;
  /** Called when the backdrop is clicked. */
  onDismiss?: (() => void) | undefined;
  children?: ReactNode;
  ref?: Ref<FocusMorphHandle<Id>>;
}

const CONTROLS = "button, [href], input, select, textarea, [tabindex]";
const EDGE_STYLE = {
  position: "fixed",
  inset: 0,
  width: 1,
  height: 1,
  clipPath: "inset(50%)",
} as const;

/**
 * Tab goes round the open dialog: everything behind it is inert, so Tab past its last control
 * reached the page's body. An edge at each end hands focus on at once: forward to the first
 * control, backward to the last.
 */
function wrapFocus(
  box: HTMLElement | null,
  e: FocusEvent<HTMLElement>,
  edge: "start" | "end",
): void {
  if (!box) return;
  const controls = controlsIn(box);
  const from = e.relatedTarget;
  // From a control inside, an edge is a wrap; from the layer itself or from outside, an entry.
  const within = from instanceof Node && from !== box && box.contains(from);
  const first = edge === "start" ? !within : within;
  (first ? controls[0] : controls.at(-1))?.focus();
}

function controlsIn(box: HTMLElement): HTMLElement[] {
  return [...box.querySelectorAll<HTMLElement>(CONTROLS)].filter(
    (c) =>
      c.tabIndex >= 0 &&
      !c.matches(":disabled, [data-focus-edge]") &&
      c.checkVisibility({ visibilityProperty: true }),
  );
}

/**
 * Shift-Tab from the layer itself (where focus lands on open): nothing before it but the inert
 * page, so the browser sent focus to the body. It goes to the last control instead.
 */
function backFromLayer(e: KeyboardEvent<HTMLDivElement>): void {
  if (e.key !== "Tab" || !e.shiftKey || e.target !== e.currentTarget) return;
  const last = controlsIn(e.currentTarget).at(-1);
  if (!last) return;
  e.preventDefault();
  last.focus();
}

export function FocusMorphLayer<Id>(props: FocusMorphLayerProps<Id>): ReactElement {
  const root = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const morph = useRef<FocusMorph<Id> | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  // The morph asks for the host on every call, never keeps the one it first saw: the grid it
  // reads is remounted (the samples opened or left, its plain or lined form) and an old grid's
  // controller knows none of the new cards, so the flight would never start.
  const fresh: MorphHost<Id> = {
    sourceRect: (id) => propsRef.current.host()?.sourceRect(id) ?? null,
    naturalSize: (id) => propsRef.current.host()?.naturalSize(id) ?? null,
    reveal: (id) => propsRef.current.host()?.reveal(id),
    pin: (id) => propsRef.current.host()?.pin(id) ?? (() => {}),
    setHidden: (id) => propsRef.current.host()?.setHidden(id),
  };

  const get = (): FocusMorph<Id> | null => {
    if (morph.current) return morph.current;
    if (!propsRef.current.host() || !root.current || !backdrop.current || !image.current) {
      return null;
    }
    morph.current = new FocusMorph(
      fresh,
      { root: root.current, backdrop: backdrop.current, image: image.current },
      {
        ...propsRef.current.options,
        reducedMotion: () => {
          const r = propsRef.current.reducedMotion;
          if (r !== undefined) return r;
          return (
            typeof matchMedia === "function" &&
            matchMedia("(prefers-reduced-motion: reduce)").matches
          );
        },
      },
    );
    return morph.current;
  };

  useEffect(() => () => morph.current?.destroy(), []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `get` reads refs only
  useImperativeHandle(
    props.ref,
    (): FocusMorphHandle<Id> => ({
      open: (id, src, fallback, still) => get()?.open(id, src, fallback, still),
      close: () => get()?.close(),
      focus: () => root.current?.focus({ preventScroll: true }),
      go: (id, src, fallback, still) => get()?.go(id, src, fallback, still),
      standStill: () => morph.current?.standStill(),
      setView: (r, glide) => morph.current?.setView(r, glide),
      get image() {
        return image.current;
      },
      get openId() {
        return morph.current?.openId ?? null;
      },
      get busy() {
        return morph.current?.busy ?? false;
      },
    }),
    [],
  );

  const named = props.label !== undefined && props.open === true;
  const modal = named && !props.beside;
  return (
    <div
      ref={root}
      className="sq-morph"
      style={{ visibility: "hidden", pointerEvents: "none" }}
      {...(named ? { "aria-label": props.label, tabIndex: -1 } : {})}
      {...(modal
        ? { role: "dialog", "aria-modal": true, onKeyDown: backFromLayer }
        : named
          ? { role: "group" }
          : {})}
    >
      <div
        ref={backdrop}
        className="sq-morph-backdrop"
        style={{ opacity: 0 }}
        onClick={() => propsRef.current.onDismiss?.()}
        aria-hidden="true"
      />
      {modal ? <FocusEdge onFocus={(e) => wrapFocus(root.current, e, "start")} /> : null}
      <img ref={image} className="sq-morph-image" alt="" draggable={false} />
      {props.children}
      {modal ? <FocusEdge onFocus={(e) => wrapFocus(root.current, e, "end")} /> : null}
    </div>
  );
}

function FocusEdge({ onFocus }: { onFocus: (e: FocusEvent<HTMLElement>) => void }): ReactElement {
  // A focus guard, like the ones Base UI puts beside its dialogs: it takes Tab only to pass it on
  // in the same moment, so a screen reader is never meant to read it.
  return (
    // biome-ignore lint/a11y/noAriaHiddenOnFocusable: a focus guard, never focused for long.
    // biome-ignore lint/a11y/noNoninteractiveTabindex: it must be in the Tab order to catch Tab.
    <span data-focus-edge="" tabIndex={0} aria-hidden="true" style={EDGE_STYLE} onFocus={onFocus} />
  );
}
