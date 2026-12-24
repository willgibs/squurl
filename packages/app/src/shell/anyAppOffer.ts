import type { HostAnyApp } from "../host.ts";

const TOAST = "any-app-offer";

/** Offers the shortcut in a toast. Never again after that, taken or not, and not to who has it. */
export async function offerAnyApp(
  anyApp: HostAnyApp,
  [offered, setOffered]: [boolean, (value: boolean) => void],
  toasts: { add(toast: object): unknown; close(id: string): void },
  onChoose: () => void,
): Promise<void> {
  if (offered) return;
  setOffered(true);
  // A shell that does not answer has nothing to offer.
  const state = await anyApp.state().catch(() => null);
  if (!state || state.keys) return;
  toasts.add({
    id: TOAST,
    title: "A shortcut can bring Squurl to the app you are in",
    actionProps: {
      children: "Choose Shortcut…",
      onClick: () => {
        toasts.close(TOAST);
        onChoose();
      },
    },
  });
}
