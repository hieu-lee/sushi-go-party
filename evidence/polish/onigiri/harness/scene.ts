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
const onigiri = (id: string, variant: number) => ({ id, type: 'onigiri', variant });
const own = [onigiri('p0', 0), onigiri('p1', 1), onigiri('p2', 2), onigiri('p3', 3), { id: 'pu', type: 'uramaki', variant: 4 }];
const opponent = [onigiri('o0', 0), onigiri('o1', 1), onigiri('o2', 2), onigiri('o3', 3)];
scene.setPlates(Array.from({ length: seats }, (_, i) => ({ id: `s${i}`, name: `Seat ${i}`, played: i === 0 ? own : opponent.map((c) => ({ ...c, id: `${c.id}-${i}` })) })), 's0');
scene.setHand([onigiri('h0', 0), onigiri('h1', 1), onigiri('h2', 2), onigiri('h3', 3), { id: 'hn', type: 'nigiri', variant: 2 }, { id: 'ht', type: 'tempura' }]);
scene.setCovered(false);
const s = scene as unknown as { running: boolean };
const t0 = performance.now();
const tick = (): void => {
  if (!s.running || performance.now() - t0 > 15000) document.title = 'ready';
  else setTimeout(tick, 50);
};
setTimeout(tick, 300);
(window as unknown as { scene: SushiScene }).scene = scene;
