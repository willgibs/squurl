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
import { FocusMorph, type MorphHost, type MorphOptions } from "./morph.ts";

export interface FocusMorphHandle<Id> {
  open(id: Id, src: string, fallback?: string): void;
  close(): void;
  go(id: Id, src: string, fallback?: string): void;
  readonly openId: Id | null;
  readonly busy: boolean;
}

export interface FocusMorphLayerProps<Id> {
  /** Usually `gridHandle.morphHost()`; read lazily on first use. */
  host: () => MorphHost<Id> | null;
  options?: Omit<MorphOptions, "reducedMotion">;
  reducedMotion?: boolean;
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
      go: (id, src, fallback) => get()?.go(id, src, fallback),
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
    <div ref={root} className="sq-morph" style={{ visibility: "hidden", pointerEvents: "none" }}>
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
