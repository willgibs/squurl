import { call } from '../bridge.js';
// Window chrome: drag-region routing, traffic-light placement across a resize, and web-view transparency.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default async function ({ main }) {
  main.innerHTML = '<div class="panel" id="panel" style="height:200px">Opaque panel. Everything around it is the ' +
    'NSVisualEffectView showing through a transparent WKWebView.</div>' +
    '<div style="margin:12px;height:60px" data-drag-region>Extra drag region inside content (e.g. an empty toolbar strip)</div>';
  await sleep(500); // let trackDragRegions report
  const btn = document.getElementById('tb-btn').getBoundingClientRect();
  const panel = document.getElementById('panel').getBoundingClientRect();
  const probes = [
    { label: 'titlebar empty area', x: 500, y: 26 },
    { label: 'titlebar button (no-drag)', x: btn.x + btn.width / 2, y: btn.y + btn.height / 2 },
    { label: 'search field (no-drag)', x: innerWidth - 100, y: 26 },
    { label: 'content panel', x: panel.x + 40, y: panel.y + 40 },
    { label: 'content drag strip', x: 300, y: panel.bottom + 40 },
  ];
  const alphaProbes = [{ x: 500, y: 26 }, { x: panel.x + 40, y: panel.y + 40 }, { x: 40, y: innerHeight - 20 }];
  const res = await call('chrome.check', { probes, alphaProbes });
  return { pageSize: [innerWidth, innerHeight], ...res };
}
