/** Stable query keys, one per Core API command and input. */
export function queryKey(command: string, input?: unknown): readonly unknown[] {
  return input === undefined ? [command] : [command, input];
}
