// Dev-only harness: the real SushiScene at table scale with soy sauce in the hand, on the own plate and on opponent plates.
// Usage on the Vite dev server: /evidence/polish/soy-sauce/harness/scene.html?seats=2|6 (the title turns 'ready' once idle).
import { SushiScene } from '../../../../src/client/scene';

const params = new URLSearchParams(location.search);
const seats = Number(params.get('seats') ?? 2);
const container = document.createElement('div');
container.style.cssText = 'position:fixed;inset:0';
document.body.appendChild(container);
const originalMedia = window.matchMedia;
window.matchMedia = (query: string) => query === '(prefers-reduced-motion: reduce)'
  ? ({ matches: true, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList)
  : originalMedia.call(window, query);
const scene = new SushiScene(container, () => {});
window.matchMedia = originalMedia;
const card = (id: string, type: string, variant?: number) => ({ id, type, variant });
const own = [card('p0', 'soy-sauce'), card('p1', 'nigiri', 2), card('p2', 'soy-sauce'), card('p3', 'tea'), card('p4', 'uramaki', 4)];
const opponent = [card('o0', 'soy-sauce'), card('o1', 'sashimi'), card('o2', 'soy-sauce'), card('o3', 'tempura')];
scene.setPlates(Array.from({ length: seats }, (_, i) => ({ id: `s${i}`, name: `Seat ${i}`, played: i === 0 ? own : opponent.map((c) => ({ ...c, id: `${c.id}-${i}` })) })), 's0');
scene.setHand([card('h0', 'soy-sauce'), card('h1', 'maki-roll', 3), card('h2', 'nigiri', 2), card('h3', 'soy-sauce'), card('h4', 'tea'), card('h5', 'pudding')]);
scene.setCovered(false);
const s = scene as unknown as { running: boolean };
const t0 = performance.now();
const tick = (): void => {
  if (!s.running || performance.now() - t0 > 15000) document.title = 'ready';
  else setTimeout(tick, 50);
};
setTimeout(tick, 300);
window.addEventListener('pagehide', () => scene.dispose(), { once: true });
