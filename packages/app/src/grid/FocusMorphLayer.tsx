// React wrapper for FocusMorph: renders the fixed overlay and exposes the
// morph through a ref. Focused-view chrome goes in `children`.
import {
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
  open(id: Id, src: string, fallback?: string): void;
  close(): void;
  go(id: Id, src: string, fallback?: string): void;
  readonly openId: Id | null;
  readonly busy: boolean;
  /** Moves keyboard focus into the layer (a modal dialog when `label` is set). */
  focus(): void;
  /** Shows the open image at `r` (zoomed or moved); null returns it to where it rests. */
  setView(r: Rect | null): void;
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
  /** Called when the backdrop is clicked. */
  onDismiss?(): void;
  children?: ReactNode;
  ref?: Ref<FocusMorphHandle<Id>>;
}

export function FocusMorphLayer<Id>(props: FocusMorphLayerProps<Id>): ReactElement {
  const root = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const morph = useRef<FocusMorph<Id> | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  const get = (): FocusMorph<Id> | null => {
    if (morph.current) return morph.current;
    const host = propsRef.current.host();
    if (!host || !root.current || !backdrop.current || !image.current) return null;
    morph.current = new FocusMorph(
      host,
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
      open: (id, src, fallback) => get()?.open(id, src, fallback),
      close: () => get()?.close(),
      focus: () => root.current?.focus({ preventScroll: true }),
      go: (id, src, fallback) => get()?.go(id, src, fallback),
      setView: (r) => morph.current?.setView(r),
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

  return (
    <div
      ref={root}
      className="sq-morph"
      style={{ visibility: "hidden", pointerEvents: "none" }}
      {...(props.label === undefined || !props.open
        ? {}
        : { role: "dialog", "aria-modal": true, "aria-label": props.label, tabIndex: -1 })}
    >
      <div
        ref={backdrop}
        className="sq-morph-backdrop"
        style={{ opacity: 0 }}
        onClick={() => propsRef.current.onDismiss?.()}
        aria-hidden="true"
      />
      <img ref={image} className="sq-morph-image" alt="" draggable={false} />
      {props.children}
    </div>
  );
}
