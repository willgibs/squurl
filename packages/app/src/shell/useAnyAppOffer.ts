// Squurl from any app is offered once, at the moment it would have helped: a picture was just carried
// from the window to another app.
import { useMemo } from "react";
import type { HostServices } from "../host.ts";
import { PREFERENCES, usePreference } from "../preferences.ts";
import type { offerAnyApp } from "./anyAppOffer.ts";
import { smallPart } from "./parts.ts";

/** The host's drag out, which offers it once a drag was taken by another app. */
export function useAnyAppOffer(
  { dragOut, anyApp }: HostServices,
  ...how: OfferTo
): HostServices["dragOut"] {
  const kept = usePreference(PREFERENCES.anyAppOffered);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it is offered with is read then.
  return useMemo(
    () =>
      dragOut &&
      (async (saves) => {
        const done = await dragOut(saves);
        if (done === "copy" && anyApp)
          void smallPart.load().then((m) => m.offerAnyApp(anyApp, kept, ...how));
        return done;
      }),
    [dragOut, anyApp, kept[0]],
  );
}

type OfferTo =
  Parameters<typeof offerAnyApp> extends [unknown, unknown, ...infer How] ? How : never;
