import { createRoot } from 'react-dom/client';
import { App, type MotionModule } from './App';
import { GridController } from './controller';
import { createMockSource } from './source';
import './style.css';

const p = new URLSearchParams(location.search);
const total = Number(p.get('n') ?? 50_000);
const latencyMs = Number(p.get('latency') ?? 40);
const variant = p.get('morph') === 'motion' ? 'motion' : 'waapi';
const overscanPx = Number(p.get('overscan') ?? 600);
const gate = Number(p.get('gate') ?? 4); // px per ms; 0 disables
const cols = Number(p.get('cols') ?? 5);

const source = await createMockSource(total, { latencyMs, uniqueUrls: p.get('unique') !== '0' });
const ctl = new GridController(source, { overscanPx, fastScrollPxPerMs: gate > 0 ? gate : Infinity });
ctl.cols = cols;
const motionMod: MotionModule | null = variant === 'motion' ? ((await import('./morphMotion')) as unknown as MotionModule) : null;

createRoot(document.getElementById('root')!).render(<App ctl={ctl} source={source} variant={variant} motionMod={motionMod} />);
void ctl.load();
