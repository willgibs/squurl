import type { ToastManagerAddOptions } from "@base-ui/react/toast";
import { timing } from "@squurl/tokens";
import {
  createContext,
  type ReactElement,
  type ReactNode,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { usePart } from "../lazy.ts";
import { PopupLate, popupPart, usePopups } from "../popupPart.tsx";
import { cleanUntrustedText } from "./untrusted.ts";

export { FRONT_TOAST } from "./toastFront.ts";

/** What a toast can offer beside its one action: it stands before it, and the toast goes with it. */
export interface ToastAlso {
  label: string;
  run(): void;
}
export type ToastOptions = ToastManagerAddOptions<{ also?: ToastAlso | undefined }>;
interface Toasts {
  add(toast: ToastOptions): string;
  close(id?: string): void;
}

/**
 * How long the region that says the toasts has stood in the page before the first is put in it: a
 * screen reader says what changes in a region it knows, not what one came with.
 */
const KNOWN_MS = 100;

export interface ToastManager extends Toasts {
  /** The newest toast that waits for the code that draws it (popupPart.tsx). */
  waiting(): ToastOptions | null;
  subscribe(fn: () => void): () => void;
  /** Hands over what waits, in the order it came, and from then on every toast. */
  connect(drawn: Toasts): () => void;
}

export function createToastManager(): ToastManager {
  let drawn: Toasts | null = null;
  let waiting: ToastOptions[] = [];
  let made = 0;
  const listeners = new Set<() => void>();
  const wait = (toasts: ToastOptions[]) => {
    waiting = toasts;
    for (const fn of listeners) fn();
  };
  return {
    add(toast) {
      made += 1;
      const known = { ...toast, id: toast.id ?? `sq-toast-${made}` };
      if (drawn) return drawn.add(known);
      wait([...waiting.filter((t) => t.id !== known.id), known]);
      return known.id;
    },
    close(id) {
      const gone = waiting.filter((t) => id === undefined || t.id === id);
      if (gone.length > 0) wait(waiting.filter((t) => !gone.includes(t)));
      for (const toast of gone) {
        toast.onClose?.();
        toast.onRemove?.();
      }
      drawn?.close(id);
    },
    waiting: () => waiting.at(-1) ?? null,
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    connect(to) {
      const known = setTimeout(() => {
        drawn = to;
        const toasts = waiting;
        wait([]);
        for (const toast of toasts) to.add(toast);
      }, KNOWN_MS);
      return () => {
        clearTimeout(known);
        drawn = null;
      };
    },
  };
}

const ToastContext = createContext<ToastManager | null>(null);
/**
 * `const toast = useToast(); toast.add({ title: "Moved to Trash", actionProps: {…} })`. An `add`
 * whose `id` is a toast still showing updates that toast in place.
 */
export function useToast(): Toasts {
  const toasts = useContext(ToastContext);
  if (!toasts) throw new Error("This stands in a <ToastProvider>.");
  return toasts;
}

export interface ToastProviderProps {
  children?: ReactNode;
  /** How long before a toast leaves on its own (`--sq-toast-timeout`); 0 keeps it. */
  timeout?: number;
  /** True while the selection bar is open: toasts then sit 8 px above it (recipes §14). */
  aboveSelectionBar?: boolean;
  toastManager?: ToastManager;
}

/**
 * Toasts (recipes §14), drawn by `ToastStack` once its code is here. One raised before that waits
 * for it; if it cannot be fetched, its words are said plainly for as long as the toast would stand.
 */
export function ToastProvider({
  children,
  timeout = timing.toastTimeout,
  aboveSelectionBar = false,
  toastManager,
}: ToastProviderProps): ReactElement {
  const [own] = useState(createToastManager);
  const toasts = toastManager ?? own;
  const popups = usePopups();
  const waiting = useSyncExternalStore(toasts.subscribe, toasts.waiting, toasts.waiting);
  usePart(popupPart, waiting !== null);
  const said = !popups && popupPart.failed() ? waiting : null;
  useEffect(() => {
    const time = said?.timeout ?? timeout;
    if (!said || time === 0) return;
    const over = setTimeout(() => toasts.close(said.id), time);
    return () => clearTimeout(over);
  }, [said, timeout, toasts]);
  return (
    <ToastContext value={toasts}>
      {children}
      {popups ? (
        <popups.ToastStack
          toasts={toasts}
          timeout={timeout}
          aboveSelectionBar={aboveSelectionBar}
        />
      ) : null}
      {said ? <PopupLate words={cleanUntrustedText(String(said.title ?? ""), 1000)} /> : null}
    </ToastContext>
  );
}
