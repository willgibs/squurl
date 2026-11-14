import { Toast as BaseToast } from "@base-ui/react/toast";
import { timing } from "@squurl/tokens";
import { X } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { IconButton } from "./Button.tsx";
import { Icon } from "./util.tsx";

/** `const toast = useToast(); toast.add({ title: "Moved to Trash", actionProps: {…} })`. */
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
 * real buttons. Toasts stack above dialogs and sheets.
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

function ToastList(): ReactElement {
  const { toasts } = BaseToast.useToastManager();
  return (
    <>
      {toasts.map((toast) => (
        <BaseToast.Root
          key={toast.id}
          toast={toast}
          className="sq-glass sq-toast"
          data-shape="capsule"
        >
          <BaseToast.Content style={{ display: "contents" }}>
            <BaseToast.Title className="sq-toast-title" />
            <BaseToast.Description className="sq-toast-description" />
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
      ))}
    </>
  );
}
