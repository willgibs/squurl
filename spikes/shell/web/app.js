import { call, log, trackDragRegions } from './bridge.js';

const params = new URLSearchParams(location.search);
const test = params.get('test') || 'demo';
trackDragRegions();

// Suppress WebKit's own context menu everywhere; the page asks for a native one instead.
document.addEventListener('contextmenu', (e) => e.preventDefault());

async function run() {
  try {
    const mod = await import(`./tests/${test.replace(/[^a-z0-9-]/g, '')}.js`);
    const result = await mod.default({ params, main: document.getElementById('main') });
    if (result !== undefined) await call('test.done', result);
  } catch (e) {
    await log(`error: ${e && e.stack || e}`);
    await call('test.done', { error: String(e && e.message || e) });
  }
}
run();
