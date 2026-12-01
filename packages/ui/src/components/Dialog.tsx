import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { PopupLayer } from "../modal.ts";
import { IconButton } from "./Button.tsx";
import { cx, Icon } from "./util.tsx";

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
        <BaseDialog.Popup className={cx("sq-glass sq-sheet", className)} data-shape="float">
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
