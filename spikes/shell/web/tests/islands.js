import { call, stats } from '../bridge.js';
// Native islands driven from the page, run unattended: the menu picks an item itself, the drag
// is started from a synthesized event, Quick Look opens and closes itself.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function recordFrames() {
  const frames = []; let last, on = true;
  const tick = (t) => { if (last !== undefined) frames.push(t - last); last = t; if (on) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  return () => { on = false; return { ...stats(frames), over20ms: frames.filter((f) => f > 20).length }; };
}

export default async function ({ main }) {
  main.innerHTML = '<div class="panel"><div class="tile" id="tile">Spinner keeps going while the menu is open?</div>' +
    '<div class="box spin" style="position:relative;left:0;top:0;margin:20px"></div></div>';
  await sleep(400);
  const out = {};

  // 1. Context menu at a page point; native auto-picks index 2 ("Copy link").
  const stop = recordFrames();
  out.menu = await call('menu.show', {
    x: 120, y: 120, auto: true, autoIndex: 2,
    items: [{ id: 'open', title: 'Open' }, { id: 'reveal', title: 'Show in Finder' }, { id: 'copy-link', title: 'Copy link' },
      { separator: true }, { id: 'delete', title: 'Move to Trash', enabled: false }],
  });
  out.menu.pageFramesWhileMenuOpen = stop();
  out.menu.correct = out.menu.chosen === 'copy-link';

  // 2. Quick Look on a generated thumbnail.
  out.quickLook = await call('quicklook.open', { files: ['thumbs/jpeg/0007.jpg', 'video/test.mp4'], close: true });

  // 3. File drag-out from a synthesized drag event (no human pointer, so it should end with no drop).
  out.drag = await call('drag.start', { files: ['thumbs/jpeg/0001.jpg', 'thumbs/jpeg/0002.jpg'], synthetic: true, timeout: 3 });
  return out;
}
