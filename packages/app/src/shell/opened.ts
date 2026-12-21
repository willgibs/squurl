import type { HostFiles, HostIntake } from "../host.ts";

/**
 * Files opened with the app (its Dock icon, Open With, the Services item) take the drop's path:
 * `ingest` is handed the host's `opened`, as a drop hands it `drop`. Asked once at start, since
 * the shell's event is not replayed (the shell answers that ask once the library is open), and
 * again each time the shell says there are more. Returns the unsubscribe, or nothing when the
 * host has no opened files (a browser).
 */
export function takeOpenedFiles(
  intake: HostIntake | undefined,
  ingest: (native: () => Promise<HostFiles>) => void,
): (() => void) | undefined {
  const opened = intake?.opened;
  if (!intake || !opened) return undefined;
  const take = () => ingest(() => opened.call(intake));
  take();
  return intake.onOpened?.(take);
}
