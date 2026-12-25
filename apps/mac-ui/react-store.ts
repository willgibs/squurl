// In a build, what stands in for `use-sync-external-store/shim` and its `with-selector`
// (vite.config.ts): the hook is React's own, which the shim would hand out too.
export { useSyncExternalStore } from "react";

/** Base UI's way for React before 19 (`@base-ui/utils/store`). */
export function useSyncExternalStoreWithSelector(): never {
  throw new Error("Only React before 19 comes here.");
}
