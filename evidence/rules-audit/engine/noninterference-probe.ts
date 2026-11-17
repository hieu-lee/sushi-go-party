// Audit probe: hidden information as non-interference. A viewer's GameView must be identical when only data
// they may not see differs: (1) another player's uncommitted/committed draft pick details, (2) another player's
// private pending choice contents (menu draw), (3) deck order. Run: pnpm exec tsx evidence/rules-audit/engine/noninterference-probe.ts
import assert from 'node:assert/strict';
import { act, createGame, getView, PRESET_MENUS, validateMenu, type GameState } from '../../../src/game/engine';
import { botAction, players, seededRandom } from '../../../src/game/testkit';

const views = (g: GameState, except: string) => g.players.filter((p) => p.id !== except).map((p) => JSON.stringify(getView(g, p.id)));
let draftChecks = 0, utensilChecks = 0, callChecks = 0, menuChecks = 0, deckChecks = 0;

for (let gi = 0; gi < 80; gi++) {
  const menu = PRESET_MENUS[gi % PRESET_MENUS.length]!.menu;
  const n = 3 + (gi % 4);
  if (validateMenu(menu, n)) continue;
  let g = createGame(players(n), menu, { seed: gi + 11 });
  const rnd = seededRandom(gi + 5);
  for (let guard = 0; guard < 3000 && (g.phase === 'draft' || g.phase === 'actions'); guard++) {
    const order = g.players.map((p) => p.id).sort(() => rnd() - 0.5);
    for (const id of order) {
      const a = botAction(g, id, rnd);
      if (!a) continue;
      // (1) draft: swap what `id` would commit; everyone else must see the same thing.
      if (g.phase === 'draft' && a.type === 'pick' && g.players.filter((p) => p.pick === null).length > 1) {
        const hand = getView(g, id).hand;
        const alt = hand.find((c) => c.id !== a.cardIds[0] && c.type !== 'special-order');
        if (alt) {
          const g1 = act(g, id, a), g2 = act(g, id, { type: 'pick', cardIds: [alt.id] });
          assert.deepEqual(views(g1, id), views(g2, id), 'pick content leaks to other viewers');
          assert.notDeepEqual(getView(g1, id), getView(g2, id), 'the picker must still see their own different picks');
          draftChecks++;
        }
      }
      // (1b) draft: whether `id` will call a utensil must stay as hidden as the card itself until everyone committed.
      if (g.phase === 'draft' && a.type === 'pick' && (a.chopsticksId || a.spoonId) && g.players.filter((p) => p.pick === null).length > 1) {
        const { chopsticksId: _c, spoonId: _s, ...bare } = a;
        const g1 = act(g, id, a), g2 = act(g, id, bare);
        assert.deepEqual(views(g1, id), views(g2, id), 'utensil declaration leaks before every pick is committed');
        assert.ok(g.players.every((p) => getView(g1, p.id).calls.length === 0), 'calls must stay empty while drafting');
        utensilChecks++;
      }
      // (1c) actions: the public call list must not depend on private pending contents (menu draw, give options).
      if (g.phase === 'actions' && g.pending && (g.pending.kind === 'menu' || g.pending.kind === 'give')) {
        const h = structuredClone(g);
        if (h.pending?.kind === 'menu') h.pending.drawn = h.pending.drawn.slice().reverse();
        if (h.pending?.kind === 'give') h.pending.options = h.pending.options.slice().reverse();
        assert.deepEqual(views(g, g.pending.playerId), views(h, g.pending.playerId), 'call list depends on private pending contents');
        callChecks++;
      }
      // (2) pending menu: replace the private draw with other deck cards.
      if (g.phase === 'actions' && g.pending?.kind === 'menu' && g.deck.length >= g.pending.drawn.length) {
        const h = structuredClone(g);
        assert.ok(h.pending?.kind === 'menu');
        const swapped = h.deck.splice(0, h.pending.drawn.length);
        h.pending.drawn = swapped;
        h.deck.push(...structuredClone(g.pending.drawn));
        assert.deepEqual(views(g, g.pending.playerId), views(h, g.pending.playerId), 'menu draw leaks');
        assert.notDeepEqual(getView(g, g.pending.playerId), getView(h, g.pending.playerId), 'the menu owner must see their private draw');
        menuChecks++;
      }
      // (3) deck order never visible.
      if (g.deck.length > 1) {
        const h = structuredClone(g);
        h.deck.reverse();
        assert.deepEqual(views(g, ''), views(h, ''), 'deck order leaks');
        deckChecks++;
      }
      g = act(g, id, a);
      break;
    }
  }
  assert.equal(g.phase, 'round-end', `case ${gi} did not complete its first round`);
}
assert.ok(draftChecks > 0 && utensilChecks > 0 && menuChecks > 0 && deckChecks > 0, 'every privacy scenario must run');
console.log(`ok: ${draftChecks} draft-pick, ${utensilChecks} utensil-declaration, ${callChecks} call-list, ${menuChecks} menu-draw, ${deckChecks} deck-order non-interference checks`);
