/** The only thing the UI knows about the core. Hosts supply an implementation. */
export interface CoreClient {
  call(command: string, input?: unknown): Promise<unknown>;
}

export function isCoreClient(value: unknown): value is CoreClient {
  return typeof value === "object" && value !== null && "call" in value;
}
