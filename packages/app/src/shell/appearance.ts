// The whole app's appearance (Settings › General, and the palette's Appearance commands).
import type { Appearance, HostServices } from "../host.ts";
import { PREFERENCES } from "../preferences.ts";
import { useHostChoice } from "./hostChoice.ts";

export const useAppearance = (
  setAppearance: HostServices["setAppearance"],
): [Appearance, (next: Appearance) => void] => useHostChoice(PREFERENCES.appearance, setAppearance);
