// Squurl from any app is offered once, at the moment it would have helped: a picture was just carried
// from the window to another app. Never again after that, taken or not, and not to who has it.
import { useCallback } from "react";
import type { HostServices } from "../host.ts";
import { PREFERENCES, usePreference } from "../preferences.ts";

/** The host's drag out, which offers it once a drag was taken by another app. */
export function useAnyAppOffer(
  host: HostServices,
  toasts: { add(toast: object): unknown },
  onChoose: () => void,
): HostServices["dragOut"] {
  const [offered, setOffered] = usePreference(PREFERENCES.anyAppOffered);
  const { dragOut, anyApp } = host;
  const drag = useCallback<NonNullable<HostServices["dragOut"]>>(
    async (saves) => {
      const done = await (dragOut as NonNullable<typeof dragOut>)(saves);
      if (done === "copy" && anyApp && !offered) {
        setOffered(true);
        if (!(await anyApp.state()).keys)
          toasts.add({
            title: "A shortcut can bring Squurl to the app you are in",
            actionProps: { children: "Choose Shortcut…", onClick: onChoose },
          });
      }
      return done;
    },
    [dragOut, anyApp, offered, setOffered, toasts, onChoose],
  );
  return dragOut && drag;
}
