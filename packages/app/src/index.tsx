/**
 * @squurl/app: the interface. `<App client={coreClient} host={hostServices} />` runs against any
 * CoreClient (the bridge in the Mac app, the mock core in a browser). It never imports a
 * transport. Import `@squurl/app/styles.css` once at the root (it brings the tokens and
 * @squurl/ui's recipes).
 */
import { TooltipProvider } from "@squurl/ui";
import { type ReactElement, useState } from "react";
import { type LeftAt, startAgain } from "./place/leftAt.ts";
import { usePlace } from "./place/usePlace.ts";
import { PreferencesProvider } from "./preferences.ts";
import { type AppProps, Shell } from "./shell/Shell.tsx";

export {
  type AnyAppState,
  type Appearance,
  type BoardFileOut,
  type BoardMovieOut,
  type BoardMovieWanted,
  type BoardPDFOut,
  type BoardPDFWanted,
  type BoardPictureOut,
  type BoardPictureWanted,
  browserHost,
  type CollectionFileAnswer,
  type CollectionFileOut,
  type CollectionFileWanted,
  type FirstScreen,
  type HostAnyApp,
  type HostFiles,
  type HostIntake,
  type HostPreferences,
  type HostServices,
  type HostUpdates,
  type KeptPictureOut,
  type LicensePackage,
  type LiftedOut,
  type LiftedUrl,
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
  // A window for each library: what was drawn from one that went is never shown with the next.
  const { now, turn, wasOpen } = usePlace(props.client);
  // But the same library that comes back is found where it was left.
  const [left, setLeft] = useState<LeftAt | null>(null);
  return (
    <TooltipProvider>
      <PreferencesProvider host={props.host?.preferences}>
        <Shell
          key={turn}
          {...props}
          where={now}
          left={startAgain(left, now)}
          onLeave={setLeft}
          wasOpen={wasOpen}
        />
      </PreferencesProvider>
    </TooltipProvider>
  );
}
