import { Toast as BaseToast } from "@base-ui/react/toast";
import { X } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { IconButton } from "./Button.tsx";
import { Icon } from "./util.tsx";

/** `const toast = useToast(); toast.add({ title: "Moved to Trash", actionProps: {…} })`. */
export const useToast = BaseToast.useToastManager;
export const createToastManager = BaseToast.createToastManager;

export interface ToastProviderProps {
  children?: ReactNode;
  /** DERIVED: 5 s before a toast leaves on its own (Base UI's default); 0 keeps it. */
  timeout?: number;
  toastManager?: ReturnType<typeof BaseToast.createToastManager>;
}

/**
 * Toasts. DERIVED: not drawn. One glass capsule at the bottom centre that rises and drops like
 * the selection bar (§5); a newer toast replaces the older one. The region is announced politely;
 * F6 moves focus into it, and its action and close buttons are real buttons.
 */
export function ToastProvider({
  children,
  timeout = 5000,
  toastManager,
}: ToastProviderProps): ReactElement {
  return (
    <BaseToast.Provider timeout={timeout} limit={1} {...(toastManager ? { toastManager } : {})}>
      {children}
      <BaseToast.Portal>
        <BaseToast.Viewport className="sq-toast-viewport">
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
