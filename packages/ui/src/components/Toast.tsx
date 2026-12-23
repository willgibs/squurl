import { Toast as BaseToast } from "@base-ui/react/toast";
import { timing } from "@squurl/tokens";
import { X } from "lucide-react";
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  useLayoutEffect,
  useRef,
} from "react";
import { IconButton } from "./Button.tsx";
import { swallowHeldReturn } from "./heldReturn.ts";
import { cleanUntrustedText } from "./untrusted.ts";
import { Icon } from "./util.tsx";

export { FRONT_TOAST } from "./toastFront.ts";

/**
 * `const toast = useToast(); toast.add({ title: "Moved to Trash", actionProps: {…} })`. An `add`
 * whose `id` is a toast still showing updates that toast in place.
 */
export function useToast(): ReturnType<typeof BaseToast.useToastManager> {
  return BaseToast.useToastManager();
}
export function createToastManager(): ReturnType<typeof BaseToast.createToastManager> {
  return BaseToast.createToastManager();
}

export interface ToastProviderProps {
  children?: ReactNode;
  /** How long before a toast leaves on its own (`--sq-toast-timeout`); 0 keeps it. */
  timeout?: number;
  /** True while the selection bar is open: toasts then sit 8 px above it (recipes §14). */
  aboveSelectionBar?: boolean;
  toastManager?: ReturnType<typeof BaseToast.createToastManager>;
}

/**
 * Toasts (recipes §14). One glass capsule at the bottom centre that rises and drops like the
 * selection bar (§5); a newer toast replaces the older one, and the timer pauses while hovered.
 * The region is announced politely; F6 moves focus into it, and its action and close buttons are
 * real buttons, on which a double click counts once (`ownPresses`). Toasts stack above dialogs and
 * sheets.
 */
export function ToastProvider({
  children,
  timeout = timing.toastTimeout,
  aboveSelectionBar = false,
  toastManager,
}: ToastProviderProps): ReactElement {
  return (
    <BaseToast.Provider timeout={timeout} limit={1} {...(toastManager ? { toastManager } : {})}>
      {children}
      <BaseToast.Portal>
        <BaseToast.Viewport
          className="sq-toast-viewport"
          data-above-selection-bar={aboveSelectionBar ? "" : undefined}
        >
          <ToastList />
        </BaseToast.Viewport>
      </BaseToast.Portal>
    </BaseToast.Provider>
  );
}

/** One run of a toast's words by the one rule, keeping a space at either end it had. */
const cleanRun = (run: string): string => {
  const words = cleanUntrustedText(run, 1000);
  if (!words) return /\s/u.test(run) ? " " : "";
  return `${/^\s/u.test(run) ? " " : ""}${words}${/\s$/u.test(run) ? " " : ""}`;
};

/**
 * Every toast's words pass the one rule for outside text, uncut (the CSS ellipsis cuts). The
 * app's own isolates around a name ("Deleted “\u2068blue\u2069” from 6 saves") are kept as pairs; every
 * run between them, and inside them, is cleaned, so a stray isolate or override is still removed.
 */
export function cleanToastText(text: string): string {
  const kept = text
    .split(/(\u2068[^\u2068\u2069]*\u2069)/u)
    .map((part) => {
      if (!(part.length >= 2 && part.startsWith("\u2068") && part.endsWith("\u2069"))) {
        return cleanRun(part);
      }
      // An isolate around nothing is itself nothing anyone sees: it goes.
      const name = cleanRun(part.slice(1, -1)).trim();
      return name ? `\u2068${name}\u2069` : "";
    })
    .join("");
  // The one rule cuts a run of combining marks after three, as if the isolates were not there,
  // so marks split across a pair's edges cannot stack higher than they could without one.
  let marks = 0;
  let out = "";
  for (const ch of kept) {
    if (ch === "\u2068" || ch === "\u2069") out += ch;
    else if (/\p{M}/u.test(ch)) {
      marks += 1;
      if (marks <= 3) out += ch;
    } else {
      marks = 0;
      out += ch;
    }
  }
  return out.replaceAll("\u2068\u2069", "").replace(/ {2,}/gu, " ").trim();
}

/**
 * A toast's words as drawn: cleaned, and a sentence, so they end with a full stop
 * (docs/design/words.md). It is added here, once, because the same words are also a row or part
 * of a longer sentence elsewhere; words that end a sentence already, or inside a name, are kept.
 */
function toastSentence(text: string): string {
  const words = cleanToastText(text);
  return !words || /[.!?\u2026][\u201d\u2019)\u2069]*$/u.test(words) ? words : `${words}.`;
}

const clean = (node: ReactNode): ReactNode =>
  typeof node === "string" ? toastSentence(node) : node;

/** A description given as lines: each its own line under the title, the toast a line taller. */
const linesOf = (node: ReactNode): string[] | null =>
  Array.isArray(node) && node.length > 0 && node.every((x) => typeof x === "string")
    ? node.map((x: string) => toastSentence(x))
    : null;

const LINE = { overflow: "hidden", textOverflow: "ellipsis" } as const;

function ToastList(): ReactElement {
  const { toasts } = BaseToast.useToastManager();
  return (
    <>
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} />
      ))}
    </>
  );
}

type ToastObject = ReturnType<typeof BaseToast.useToastManager>["toasts"][number];

/**
 * Toasts stand in one place, so a button of one takes the place of another's under a pointer that
 * has not moved, and one press can be an undo of thousands of saves. A toast's buttons take a first
 * click only, never the second of a double click, whichever toast had the first; and of a held
 * Return the first press, whose repeats reach nothing else either.
 */
const ownPresses = {
  onClickCapture: (e: MouseEvent) => {
    if (e.detail <= 1) return;
    e.preventDefault();
    e.stopPropagation();
  },
  onKeyDownCapture: (e: KeyboardEvent) => {
    if (e.key !== "Enter") return;
    if (e.repeat) e.preventDefault();
    else swallowHeldReturn();
  },
};

/**
 * The focus goes from a toast that leaves to the one that comes to the front. Base UI hands it on
 * while that one is still inert, and an inert toast takes none: it would be lost to the page.
 */
function useFocusFromBefore({ limited }: ToastObject) {
  const root = useRef<HTMLDivElement>(null);
  const waited = useRef(limited);
  useLayoutEffect(() => {
    const held = document.activeElement;
    const before = waited.current && !limited && held?.closest(".sq-toast[data-ending-style]");
    if (before && held?.matches(":focus-visible")) root.current?.focus({ preventScroll: true });
    waited.current = limited;
  }, [limited]);
  return root;
}

/** One toast as drawn (exported for its test; the app adds toasts through `useToast`). */
export function ToastItem({ toast }: { toast: ToastObject }): ReactElement {
  const lines = linesOf(toast.description);
  const root = useFocusFromBefore(toast);
  const title = <BaseToast.Title className="sq-toast-title">{clean(toast.title)}</BaseToast.Title>;
  return (
    <BaseToast.Root
      toast={toast}
      ref={root}
      {...ownPresses}
      className="sq-glass sq-toast"
      data-shape="capsule"
      data-lines={lines ? lines.length + 1 : undefined}
      style={lines ? { height: "auto", paddingBlock: 8 } : undefined}
    >
      <BaseToast.Content style={{ display: "contents" }}>
        {lines ? (
          <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
            {title}
            <BaseToast.Description className="sq-toast-description" render={<div />}>
              {lines.map((line, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the lines are fixed for a toast
                <div key={i} style={LINE}>
                  {line}
                </div>
              ))}
            </BaseToast.Description>
          </div>
        ) : (
          <>
            {title}
            <BaseToast.Description className="sq-toast-description">
              {clean(toast.description)}
            </BaseToast.Description>
          </>
        )}
        {toast.actionProps ? (
          <BaseToast.Action className="sq-unbutton sq-button" data-variant="quiet" />
        ) : null}
        <BaseToast.Close
          render={
            <IconButton label="Dismiss" size={32} tone="on-glass">
              <Icon icon={X} />
            </IconButton>
          }
        />
      </BaseToast.Content>
    </BaseToast.Root>
  );
}
