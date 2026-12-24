// The shortcut for Squurl from any app, for its row in Settings: what the shell says of it, asked
// each time Settings opens, and what a person does to it there.
import type { AnyAppRowProps } from "@squurl/ui";
import { useCallback, useEffect, useState } from "react";
import type { AnyAppState, HostAnyApp, ShortcutKeys } from "../host.ts";

export function useAnyApp(host: HostAnyApp | undefined, open: boolean): AnyAppRowProps | undefined {
  const [state, setState] = useState<AnyAppState | null>(null);
  const [recording, setRecording] = useState(false);
  useEffect(() => {
    if (!host || !open) return;
    let live = true;
    host.state().then(
      (s) => live && setState(s),
      () => {},
    );
    // Settings closes while a shortcut is being pressed: the one there was works again.
    return () => {
      live = false;
      setRecording((on) => {
        if (on) void host.pause(false).catch(() => {});
        return false;
      });
    };
  }, [host, open]);
  const record = useCallback(
    (on: boolean) => {
      setRecording(on);
      setState((s) => s && { ...s, refused: null });
      void host?.pause(on).catch(() => {});
    },
    [host],
  );
  const choose = useCallback(
    async (keys: ShortcutKeys | null) => {
      const next = await host?.choose(keys).catch(() => null);
      if (!next) return;
      setState(next);
      // Refused: the row says why and hears the next one.
      setRecording(next.refused !== null);
      if (next.refused !== null) void host?.pause(true).catch(() => {});
    },
    [host],
  );
  if (!state) return undefined;
  return {
    keys: state.keys,
    works: state.works,
    refused: state.refused,
    suggestion: { keys: state.suggestion.keys, onUse: () => void choose(state.suggestion) },
    recording,
    onRecord: record,
    onPress: (keys) => void choose(keys),
    onClear: () => void choose(null),
  };
}
