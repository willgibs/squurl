import { call, stats } from '../bridge.js';
// Page -> native round trips through WKScriptMessageHandlerWithReply, then native -> page pushes
// through callAsyncJavaScript (run natively by `push.run`).
export default async function () {
  const N = 1000;
  for (let i = 0; i < 50; i++) await call('echo', { i }); // warm up
  await call('echo.stats');

  const seq = [];
  for (let i = 0; i < N; i++) {
    const t = performance.now();
    await call('echo', { i, payload: 'x'.repeat(64) });
    seq.push(performance.now() - t);
  }
  const roundTripNative = await call('echo.stats');

  let t = performance.now();
  await Promise.all(Array.from({ length: N }, (_, i) => call('echo', { i })));
  const parallelTotalMs = performance.now() - t;

  // A windowed-query-sized reply: 5,000 compact records.
  const big = [];
  for (let r = 0; r < 5; r++) {
    t = performance.now();
    const page = await call('bigPage', { n: 5000 });
    big.push(performance.now() - t);
    if (page.length !== 5000) throw new Error('bad page');
  }

  const bigJson = [];
  for (let r = 0; r < 5; r++) {
    t = performance.now();
    const page = JSON.parse(await call('bigPageJSON', { n: 5000 }));
    bigJson.push(performance.now() - t);
    if (page.length !== 5000) throw new Error('bad page');
  }

  // Timer resolution check: performance.now() granularity limits sub-ms numbers.
  const g = []; let a = performance.now();
  const tEnd = performance.now() + 200;
  while (g.length < 20 && performance.now() < tEnd) { const b = performance.now(); if (b !== a) { g.push(b - a); a = b; } }

  const push = await call('push.run', { n: N });
  return {
    crossOriginIsolated: self.crossOriginIsolated,
    roundTripNativeClock: roundTripNative, roundTripPageClock: stats(seq), parallel: { n: N, totalMs: parallelTotalMs, perCallMs: parallelTotalMs / N },
    bigPage5000: stats(big), bigPage5000AsJSONString: stats(bigJson), isSecureContext: self.isSecureContext, timerGranularityMs: g.length ? Math.min(...g) : null, push,
  };
}
