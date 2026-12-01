import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { PopupLayer } from "../modal.ts";
import { IconButton } from "./Button.tsx";
import { cx, Icon } from "./util.tsx";

const CONTROLS =
  "button, [href], input, select, textarea, summary, [tabindex], [contenteditable='true']";

/**
 * A ref for a modal popup that keeps Tab inside it with no frame in between. Base UI traps Tab
 * with focus guards beside the popup and moves focus on from a guard in the next animation frame;
 * a second key before that frame (a held Tab, a busy machine) went on past the guard to the page's
 * body and the app behind (1.9 has no option to move at once). Here a guard that takes focus hands
 * it straight to the popup's last control (the guard before) or first (the guard after), and the
 * library's own late move is not asked for (it would undo a Tab pressed within that frame). React
 * dispatches `onFocus` in the bubble phase, so stopping the event in the capture phase is enough. React
 * 19 runs the returned cleanup.
 */
export function holdTabInside(popup: HTMLElement | null): (() => void) | undefined {
  const host = popup?.parentElement;
  if (!popup || !host) return undefined;
  const onFocusIn = (e: FocusEvent) => {
    const guard = e.target;
    if (!(guard instanceof HTMLElement) || !guard.hasAttribute("data-base-ui-focus-guard")) return;
    if (guard.parentElement !== host) return;
    const controls = [...popup.querySelectorAll<HTMLElement>(CONTROLS)].filter(
      (c) =>
        c.tabIndex >= 0 &&
        !c.matches(":disabled") &&
        !c.closest("[inert]") &&
        c.checkVisibility({ visibilityProperty: true }),
    );
    const before = guard.compareDocumentPosition(popup) & Node.DOCUMENT_POSITION_FOLLOWING;
    const to = before ? controls.at(-1) : controls[0];
    if (!to) return;
    e.stopPropagation();
    to.focus();
  };
  host.addEventListener("focusin", onFocusIn, true);
  return () => host.removeEventListener("focusin", onFocusIn, true);
}

/** Root: `open`, `defaultOpen`, `onOpenChange`. Modal: focus is trapped, Escape closes. */
export function Dialog(props: ComponentProps<typeof BaseDialog.Root>): ReactElement {
  return <BaseDialog.Root {...props} />;
}
/** Pass your button through `render`. Focus returns to it when the dialog closes. */
export function DialogTrigger(props: ComponentProps<typeof BaseDialog.Trigger>): ReactElement {
  return <BaseDialog.Trigger {...props} />;
}
export function DialogClose(props: ComponentProps<typeof BaseDialog.Close>): ReactElement {
  return <BaseDialog.Close {...props} />;
}

export interface DialogContentProps {
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  /** Buttons at the bottom right; wrap the dismissing one in `<DialogClose render={…} />`. */
  actions?: ReactNode;
  className?: string;
  /** Where focus goes on open (Base UI `initialFocus`); by default, the first control. */
  initialFocus?: ComponentProps<typeof BaseDialog.Popup>["initialFocus"];
  /** Where focus goes on close (Base UI `finalFocus`); by default, back where it came from. */
  finalFocus?: ComponentProps<typeof BaseDialog.Popup>["finalFocus"];
  /** Opened over another dialog (Settings): Base UI draws no scrim for a nested dialog unless told. */
  nested?: boolean;
}

/**
 * A modal dialog (recipes §14): the overlay recipe centred over the scrim, 420 px wide, with the
 * palette's scale-and-fade.
 */
export function DialogContent({
  title,
  description,
  children,
  actions,
  className,
  initialFocus,
  finalFocus,
  nested = false,
}: DialogContentProps): ReactElement {
  return (
    <PopupLayer.Provider value="modal">
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="sq-scrim" forceRender={nested} />
        <BaseDialog.Viewport className="sq-dialog-viewport">
          <BaseDialog.Popup
            className={cx("sq-glass sq-dialog", className)}
            data-material="overlay"
            ref={holdTabInside}
            {...(initialFocus === undefined ? {} : { initialFocus })}
            {...(finalFocus === undefined ? {} : { finalFocus })}
          >
            <BaseDialog.Title className="sq-dialog-title">{title}</BaseDialog.Title>
            {description ? (
              <BaseDialog.Description className="sq-dialog-description">
                {description}
              </BaseDialog.Description>
            ) : null}
            {children}
            {actions ? <div className="sq-dialog-actions">{actions}</div> : null}
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
      </BaseDialog.Portal>
    </PopupLayer.Provider>
  );
}

export interface SheetContentProps {
  title: string;
  children?: ReactNode;
  className?: string;
}

/**
 * A side sheet: the inspector recipe (§6) as a modal panel at the right, slid 16 px in. It is
 * modal, so it gets the scrim (recipes §14); an outside press or Escape closes it.
 */
export function SheetContent({ title, children, className }: SheetContentProps): ReactElement {
  return (
    <PopupLayer.Provider value="modal">
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="sq-scrim" />
        <BaseDialog.Popup
          className={cx("sq-glass sq-sheet", className)}
          data-shape="float"
          ref={holdTabInside}
        >
          <div className="sq-sheet-header">
            <BaseDialog.Title className="sq-sheet-title">{title}</BaseDialog.Title>
            <BaseDialog.Close
              render={
                <IconButton label="Close" size={28} tone="on-glass">
                  <Icon icon={X} />
                </IconButton>
              }
            />
          </div>
          {children}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </PopupLayer.Provider>
  );
}

export function SheetSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}): ReactElement {
  return (
    <section className="sq-sheet-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}
