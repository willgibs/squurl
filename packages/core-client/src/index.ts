export { newBatchId } from "./batch.ts";
export {
  type CallArgs,
  type CallOptions,
  type ClientOptions,
  type CoreApi,
  type CoreClient,
  CoreError,
  createApi,
  createCoreClient,
  type Transport,
} from "./client.ts";
export {
  BRIDGE_MAX_IN_FLIGHT,
  bridgeError,
  bridgeTransport,
  CORE_EVENT,
  CORE_RECONNECTED,
  CORE_REQUEST,
  type CoreHandler,
  EVENT_NAMES,
  type InProcessOptions,
  inProcessTransport,
  OPENED_EVENT,
  OPENED_REQUEST,
  type SquurlBridge,
} from "./transports.ts";

/** Duck-typed check for a CoreClient handed over by a host. */
export function isCoreClient(value: unknown): value is import("./client.ts").CoreClient {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { call?: unknown }).call === "function" &&
    typeof (value as { subscribe?: unknown }).subscribe === "function"
  );
}
