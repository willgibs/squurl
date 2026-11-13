import { call } from '../bridge.js';
// Starts NSColorSampler from the page. Picking needs a human click, so this only checks that the
// sampler appears; the app quits right after, which dismisses it.
export default async function () {
  await new Promise((r) => setTimeout(r, 400));
  return { sampler: await call('color.sample', { probeAfter: 1.2 }) };
}
