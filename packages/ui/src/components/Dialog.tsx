import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { IconButton } from "./Button.tsx";
import { cx, Icon } from "./util.tsx";

/** Root: `open`, `defaultOpen`, `onOpenChange`. Modal: focus is trapped, Escape closes. */
export const Dialog = BaseDialog.Root;
/** Pass your button through `render`. Focus returns to it when the dialog closes. */
export const DialogTrigger = BaseDialog.Trigger;
export const DialogClose = BaseDialog.Close;

export interface DialogContentProps {
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  /** Buttons at the bottom right; wrap the dismissing one in `<DialogClose render={…} />`. */
  actions?: ReactNode;
  className?: string;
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
}: DialogContentProps): ReactElement {
  return (
    <BaseDialog.Portal>
      <BaseDialog.Backdrop className="sq-scrim" />
      <BaseDialog.Viewport className="sq-dialog-viewport">
        <BaseDialog.Popup className={cx("sq-glass sq-dialog", className)} data-material="overlay">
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
