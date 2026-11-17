// Audit probe: runs many seeded random games through getView/act and asserts rule invariants after EVERY action.
// Run: pnpm exec tsx evidence/rules-audit/engine/invariant-fuzz.ts [games]
import assert from 'node:assert/strict';
import { PRESET_MENUS, act, createGame, nextRound, validateMenu, type GameState, type Menu } from '../../../src/game/engine';
import { botAction, players, seededRandom } from '../../../src/game/testkit';

const games = Number(process.argv[2] ?? 60);
assert.ok(Number.isInteger(games) && games > 0, 'games must be a positive integer');

function customMenus(rnd: () => number): Menu[] {
  const pick = <T,>(xs: readonly T[], n: number) => [...xs].sort(() => rnd() - 0.5).slice(0, n);
  const out: Menu[] = [];
  for (let i = 0; i < 40; i++) {
    out.push({
      roll: pick(['maki-roll', 'temaki', 'uramaki'], 1)[0]!,
      appetizers: pick(['tempura', 'sashimi', 'dumpling', 'eel', 'tofu', 'onigiri', 'edamame', 'miso-soup'], 3),
      specials: pick(['chopsticks', 'soy-sauce', 'tea', 'menu', 'spoon', 'special-order', 'takeout-box', 'wasabi'], 2),
      dessert: pick(['pudding', 'green-tea-ice-cream', 'fruit'], 1)[0]!,
    });
  }
  return out;
}

function check(g: GameState, label: string) {
  for (const p of g.players) {
    const ids = new Set(p.played.map((c) => c.id));
    for (const c of p.played) {
      if (c.onWasabi !== undefined) {
        const w = p.played.find((x) => x.id === c.onWasabi);
        assert.ok(w && !w.flipped && w.as.type === 'wasabi', `${label}: nigiri ${c.id} on missing/flipped wasabi`);
        assert.ok(!c.flipped && c.as.type === 'nigiri', `${label}: onWasabi on non-nigiri`);
        assert.equal(p.played.filter((x) => x.onWasabi === c.onWasabi).length, 1, `${label}: two nigiri on one wasabi`);
      }
      if (c.copying !== undefined) assert.ok(c.type === 'special-order');
      assert.ok(c.turn >= 1 && c.turn <= g.turn, `${label}: bad turn`);
    }
    assert.equal(ids.size, p.played.length);
    if (g.phase !== 'finished') {
      const urIcons = p.played.filter((c) => !c.flipped && c.as.type === 'uramaki').reduce((s, c) => s + (c.as.variant ?? 0), 0);
      if (g.phase === 'draft' && g.uramakiPlaces < 3) assert.ok(urIcons < 10, `${label}: ${p.id} holds ${urIcons} uramaki icons with places left`);
    }
    // played bonus cards never reference an unplayed hand card
    for (const c of p.hand) assert.ok(!ids.has(c.id));
  }
  if (g.turn > 0) {
    const perTurn = new Map<number, number>();
    for (const p of g.players) for (const c of p.played) if (!c.flipped && c.as.type === 'miso-soup') perTurn.set(c.turn, (perTurn.get(c.turn) ?? 0) + 1);
    for (const [t, n] of perTurn) assert.ok(n <= 1, `${label}: ${n} miso soups from turn ${t} survived`);
  }
  assert.equal(g.queue.length === 0 || g.phase === 'actions', true, `${label}: queue only during actions`);
  if (g.phase === 'actions') assert.ok(g.pending !== null, `${label}: actions phase without pending`);
  else assert.equal(g.pending, null);
}

let steps = 0, completed = 0;
const rndMenu = seededRandom(99);
const menus = [...PRESET_MENUS.map((p) => p.menu), ...customMenus(rndMenu)];
for (let gi = 0; gi < games; gi++) {
  const menu = menus[gi % menus.length]!;
  const legalCounts = [2, 3, 4, 5, 6, 7, 8].filter((n) => validateMenu(menu, n) === null);
  assert.ok(legalCounts.length > 0, `menu ${gi % menus.length} has no legal table size`);
  const n = legalCounts[gi % legalCounts.length]!;
  let g = createGame(players(n), menu, { seed: gi + 1 });
  const rnd = seededRandom(gi * 7 + 3);
  for (let round = 1; round <= 3; round++) {
    for (let guard = 0; guard < 5000 && (g.phase === 'draft' || g.phase === 'actions'); guard++) {
      const order = g.players.map((p) => p.id).sort(() => rnd() - 0.5);
      let acted = false;
      for (const id of order) {
        const a = botAction(g, id, rnd);
        if (a) {
          g = act(g, id, a);
          check(g, `game ${gi} ${n}p round ${round} step ${steps++}`);
          acted = true;
          break;
        }
      }
      assert.ok(acted, `game ${gi} stalled in ${g.phase}`);
    }
    assert.equal(g.phase, round < 3 ? 'round-end' : 'finished', `game ${gi} round ${round} did not finish`);
    if (round < 3) g = nextRound(g);
  }
  completed++;
}
assert.equal(completed, games);
console.log(`ok: ${steps} actions checked across ${completed} complete three-round games`);
