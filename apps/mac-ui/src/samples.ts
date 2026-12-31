// The sample library's core and host, fetched when it is opened (hosts.ts).
import type { SampleSession } from "@squurl/app";
import { sampleHost } from "@squurl/app/sample";
import { openSampleCore } from "@squurl/core-mock/sample";

export { browserPreferences } from "@squurl/app/sample";

/** A fresh sample core and its host: the sample pictures, or `generated` items for `just dev`. */
export function samples(generated?: Parameters<typeof openSampleCore>[0]) {
  const core = openSampleCore(generated);
  return {
    ...sampleHost(core.client, generated ? {} : { pictureOf: core.pictureOf }),
    close: core.close,
  };
}

/**
 * The sample library opened at run time beside the person's own (the Mac app with the real
 * core): a fresh core each time; `close()` ends its worker, so nothing of it is kept.
 */
export function sampleSession(): SampleSession {
  const { client, host, close } = samples();
  const { mediaUrl, liftedUrl } = host;
  return { client, mediaUrl, ...(liftedUrl && { liftedUrl }), close };
}
