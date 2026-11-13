import { call } from '../bridge.js';
// Interactive demo for the checks that need a human hand. Stays open; quit with Cmd-Q.
export default async function ({ main }) {
  main.innerHTML = `
  <div class="panel">
    <p><b>Drag the window</b> by the empty title-bar strip (double-click it to zoom). The button and search field must not drag.</p>
    <p><b>Drag out:</b> drag a tile into Finder or another app.
       "mousedown" tiles start the native drag after a 4 px move; "dragstart" tiles cancel WebKit's drag and start ours.</p>
    <div id="tiles"></div>
    <p><b>Right-click</b> a tile for a native menu. <b>Space</b> on a selected tile opens Quick Look.
       <button id="sample">Sample a colour</button> <span id="status"></span></p>
    <video src="squurl-media://media/video/test.mp4" controls muted playsinline width="480"></video>
  </div>`;
  const status = document.getElementById('status');
  const files = [];
  for (let i = 0; i < 6; i++) files.push(`thumbs/jpeg/${String(i).padStart(4, '0')}.jpg`);
  const tiles = document.getElementById('tiles');
  let selected = files[0];
  files.forEach((f, i) => {
    const el = document.createElement('div');
    el.className = 'tile';
    const mode = i % 2 ? 'dragstart' : 'mousedown';
    el.innerHTML = `<img src="squurl-media://media/${f}" style="width:100%;pointer-events:none"><div>${mode}</div>`;
    if (mode === 'dragstart') {
      el.draggable = true;
      el.addEventListener('dragstart', (e) => {
        e.preventDefault();
        call('drag.start', { files: [f] }).then((r) => { status.textContent = `drag ended: ${JSON.stringify(r)}`; });
      });
    } else {
      el.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        selected = f;
        const x0 = e.clientX, y0 = e.clientY;
        const move = (m) => {
          if (Math.hypot(m.clientX - x0, m.clientY - y0) < 4) return;
          window.removeEventListener('mousemove', move);
          call('drag.start', { files: [f] }).then((r) => { status.textContent = `drag ended: ${JSON.stringify(r)}`; });
        };
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', () => window.removeEventListener('mousemove', move), { once: true });
      });
    }
    el.addEventListener('click', () => { selected = f; });
    el.addEventListener('contextmenu', async (e) => {
      e.preventDefault();
      const r = await call('menu.show', { x: e.clientX, y: e.clientY, items: [
        { id: 'quicklook', title: 'Quick Look' }, { id: 'copy', title: 'Copy' }, { separator: true }, { id: 'trash', title: 'Move to Trash' }] });
      status.textContent = `menu: ${r.chosen}`;
      if (r.chosen === 'quicklook') call('quicklook.open', { files: [f] });
    });
    tiles.appendChild(el);
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === ' ' && document.activeElement.tagName !== 'INPUT') { e.preventDefault(); call('quicklook.open', { files: [selected] }); }
  });
  document.getElementById('sample').onclick = async () => {
    const c = await call('color.sample');
    status.textContent = c.cancelled ? 'sampler cancelled' : `sampled rgb(${[c.r, c.g, c.b].map((v) => Math.round(v * 255))})`;
  };
  return undefined;
}
