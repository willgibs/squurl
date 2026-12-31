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
import type { PictureRect, Rect } from "./layout.ts";
import { FocusMorph, type MorphHost, type MorphOptions, type PictureFlight } from "./morph.ts";
import { backFromLayer, TabRound } from "./TabRound.tsx";

export interface FocusMorphHandle<Id> {
  /** `still` opens without the flight: a save that stands as a page has no picture to fly. `at`: the
   * picture sets out from there, not from its card. */
  open(id: Id, src: string, fallback?: string, still?: boolean, at?: PictureRect): void;
  /** Closes at once: something else shows the picture where it stands. */
  leave(): void;
  /** `until`: the grid is to show other rows, and the picture waits for its place among them. */
  close(until?: Promise<void>): void;
  go(id: Id, src: string, fallback?: string, still?: boolean): void;
  /** The open save stands as a page from now on (its picture failed after it opened). */
  standStill(): void;
  readonly openId: Id | null;
  readonly busy: boolean;
  /** Moves keyboard focus into the layer (a modal dialog when `label` is set). */
  focus(): void;
  /** Shows the open image at `r` (zoomed or moved), gliding there if asked; null rests it. Answers
   * with its way, if it is seen to go one. */
  setView(r: Rect | null, glide?: boolean): PictureFlight | null;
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
    sourceRect: (id, atRest) => propsRef.current.host()?.sourceRect(id, atRest) ?? null,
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
      open: (id, src, fallback, still, at) => get()?.open(id, src, fallback, still, at),
      leave: () => morph.current?.leave(),
      close: (until) => get()?.close(until),
      focus: () => root.current?.focus({ preventScroll: true }),
      go: (id, src, fallback, still) => get()?.go(id, src, fallback, still),
      standStill: () => morph.current?.standStill(),
      setView: (r, glide) => morph.current?.setView(r, glide) ?? null,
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
      <TabRound box={root} on={modal}>
        <img ref={image} className="sq-morph-image" alt="" draggable={false} />
        {props.children}
      </TabRound>
    </div>
  );
}
