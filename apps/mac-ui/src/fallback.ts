import { CoreError } from "@squurl/core-client";

/**
 * True only when the shell itself answered `unavailable`: the native core is not wired in yet,
 * so the sample library stands in. Any other failure, including an APP_NOT_RUNNING that the
 * core sends itself, is a real error that the interface shows with a Retry.
 */
export function coreNotWiredIn(error: unknown): boolean {
  return (
    error instanceof CoreError &&
    error.code === "APP_NOT_RUNNING" &&
    error.error.details?.bridgeCode === "unavailable"
  );
}
