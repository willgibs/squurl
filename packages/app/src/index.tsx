/**
 * @squurl/app: the interface. `<App client={coreClient} host={hostServices} />` runs against any
 * CoreClient (the bridge in the Mac app, the mock core in a browser). It never imports a
 * transport. Import `@squurl/app/styles.css` once at the root (it brings the tokens and
 * @squurl/ui's recipes).
 */
import { TooltipProvider } from "@squurl/ui";
import type { ReactElement } from "react";
import { PreferencesProvider } from "./preferences.ts";
import { type AppProps, Shell } from "./shell/Shell.tsx";

export {
  type AnyAppState,
  type Appearance,
  type BoardPDFOut,
  type BoardPDFWanted,
  type BoardPictureOut,
  type BoardPictureWanted,
  browserHost,
  type FirstScreen,
  type HostAnyApp,
  type HostFiles,
  type HostIntake,
  type HostPreferences,
  type HostServices,
  type HostUpdates,
  type KeptPictureOut,
  type LicensePackage,
  type MediaUse,
  type PageAsk,
  type SampleSession,
  type SettingsControls,
  type TextSize,
  type UpdateState,
} from "./host.ts";
export { type Leaving, watchChanges } from "./leaving.ts";
export { type PaletteCommand, paletteCommands, usePaletteCommands } from "./palette/index.tsx";
export { PreferencesProvider, storedAppearance, storedTextSize } from "./preferences.ts";
export type { AppProps, InitialState, ShellProbe } from "./shell/Shell.tsx";
export type { CardSize, Mode, ViewId } from "./shell/views.ts";

export function App(props: AppProps): ReactElement {
  return (
    <TooltipProvider>
      <PreferencesProvider host={props.host?.preferences}>
        <Shell {...props} />
      </PreferencesProvider>
    </TooltipProvider>
  );
}
