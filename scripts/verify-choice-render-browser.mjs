// Prints a browser function that renders the real choice dialogs from real engine states.
// Run it in a private dev /healthz page emulated at 390x844 (touch), e.g. through a task-owned browser page:
//   node scripts/verify-choice-render-browser.mjs > /tmp/fn.js   (then evaluate the printed async function)
// The renderers are extracted from src/client/main.ts, so this checks the shipped markup, not a copy.
// States come from the engine itself: random legal bots play full games of four advanced menus until every
// choice kind has appeared (takeout with a nigiri sitting on wasabi included). Each rendered dialog is compared
// with the engine's own options: one control per legal option, disabled exactly for the illegal ones, distinct
// visible text for identical-looking dishes, initial focus on the title, nothing wider than the phone.
// Focused played-card fixtures also check the draft copy selector's wasabi eligibility.
import fs from 'node:fs';
import ts from 'typescript';

const source = ts.createSourceFile('main.ts', fs.readFileSync('src/client/main.ts', 'utf8'), ts.ScriptTarget.Latest, true);
const names = ['button', 'dishChip', 'playedLabel', 'cardLabel', 'askLabel', 'nameOf', 'dialogShell', 'cardButton', 'choiceDialog', 'choiceKeyOf', 'choiceIdentity', 'copyTargets', 'emptyWasabiExists', 'copySelect', 'FOCUSABLE'];
// Helpers that older checkouts did not have yet: skipped when absent so the checks themselves can fail.
const optional = new Set(['cardLabel', 'choiceKeyOf', 'choiceIdentity']);
const declares = (node, name) =>
  (ts.isFunctionDeclaration(node) && node.name?.text === name) ||
  (ts.isVariableStatement(node) && node.declarationList.declarations.some((d) => ts.isIdentifier(d.name) && d.name.text === name));
const functions = names
  .map((name) => {
    const node = source.statements.find((n) => declares(n, name));
    if (!node && optional.has(name)) return '';
    if (!node) throw new Error(`Missing renderer: ${name}`);
    return node.getText(source);
  })
  .join('\n');
const compiled = ts.transpileModule(functions, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

process.stdout.write(`async () => {
  const meta = document.createElement('meta');
  meta.name = 'viewport'; meta.content = 'width=device-width, initial-scale=1'; document.head.append(meta);
  await import('/src/client/style.css');
  await import('/src/client/score-animation.css');
  await document.fonts.ready;
  const { DISHES, dishName } = await import('/src/game/catalog.ts');
  const { createGame, getView, act, nextRound } = await import('/src/game/engine.ts');
  const { newGame, rigPlayed, rigTurn } = await import('/src/game/testkit.ts');
  // A seated host (End game is offered only from a seat the table can hear).
  const connection = { isSeated: true };
  const { escape, icon, dishImage } = await import('/src/client/ui.ts');
  const ui = { choiceSel: [], useWasabi: true };
  ${compiled}

  const MENUS = {
    box: { roll: 'maki-roll', appetizers: ['tempura', 'sashimi', 'onigiri'], specials: ['wasabi', 'takeout-box'], dessert: 'pudding' },
    order: { roll: 'uramaki', appetizers: ['onigiri', 'tofu', 'miso-soup'], specials: ['special-order', 'menu'], dessert: 'fruit' },
    utensils: { roll: 'temaki', appetizers: ['tempura', 'onigiri', 'dumpling'], specials: ['spoon', 'chopsticks'], dessert: 'pudding' },
    sticks: { roll: 'maki-roll', appetizers: ['tempura', 'sashimi', 'tofu'], specials: ['special-order', 'chopsticks'], dessert: 'green-tea-ice-cream' },
  };
  // Bots spend bonus cards first, except in the box menu where wasabi and nigiri go down before the takeout box.
  let preference = ['special-order', 'takeout-box', 'menu', 'chopsticks', 'spoon', 'wasabi'];
  const rank = (card) => (preference.indexOf(card.type) + 1 || 99);
  function answer(state, view, id) {
    const c = view.choice;
    switch (c.kind) {
      case 'chopsticks': return { type: 'chopsticks', cardId: c.options[0].id };
      case 'spoon': return { type: 'spoon', ask: c.asks.find((a) => a.variant === undefined && a.type === 'nigiri') ?? c.asks[0] };
      case 'give': return { type: 'give', cardId: c.options[c.options.length - 1].id };
      case 'menu': return { type: 'menu', cardId: c.choosable[0] };
      case 'copy': return { type: 'copy', cardId: c.targets[0].id };
      case 'takeout': return { type: 'takeout', cardIds: c.options.slice(0, 1).map((o) => o.id) };
    }
  }
  function* states(menuKey, seed) {
    const players = ['a', 'b', 'c'].map((id) => ({ id, name: id.toUpperCase() + 'ai' }));
    preference = menuKey === 'box' ? ['wasabi', 'nigiri', 'takeout-box'] : ['special-order', 'takeout-box', 'menu', 'chopsticks', 'spoon', 'wasabi'];
    let state = createGame(players, MENUS[menuKey], { seed });
    for (let guard = 0; guard < 4000 && state.phase !== 'finished'; guard++) {
      if (state.phase === 'round-end') { state = nextRound(state); continue; }
      if (state.phase === 'draft') {
        for (const p of players) {
          const v = getView(state, p.id);
          if (v.myPick !== null || v.hand.length === 0) continue;
          const first = [...v.hand].sort((x, y) => rank(x) - rank(y))[0];
          const pick = { type: 'pick', cardIds: [first.id] };
          if (v.bonuses.chopsticks[0] && v.hand.length > 1) pick.chopsticksId = v.bonuses.chopsticks[0];
          else if (v.bonuses.spoon[0]) pick.spoonId = v.bonuses.spoon[0];
          if (first.type === 'special-order') {
            const me = v.players.find((x) => x.id === p.id);
            const targets = me.played.filter((x) => x.as.type !== 'menu' && x.as.type !== 'takeout-box');
            if (targets.length) { pick.copyId = targets[0].id; }
          }
          state = act(state, p.id, pick);
        }
      } else {
        const who = state.pending?.playerId;
        const view = getView(state, who);
        yield { state, view, who };
        state = act(state, who, answer(state, view));
      }
    }
  }
  const frame = () => new Promise(requestAnimationFrame);
  const inside = (el) => { const r = el.getBoundingClientRect(); return r.left >= -0.5 && r.right <= innerWidth + 0.5; };
  document.body.innerHTML = '<div id="ui" class="game-screen"></div>';
  const root = document.getElementById('ui');
  const samples = {};
  const failures = [];
  const wanted = (kind, view) => {
    if (kind === 'takeout') return view.choice.options.some((o) => o.onWasabi) ? 'takeout-wasabi' : 'takeout';
    return kind;
  };
  const needs = ['chopsticks', 'spoon', 'give', 'menu', 'copy', 'takeout', 'takeout-wasabi'];
  for (const menuKey of Object.keys(MENUS)) {
    for (let seed = 1; seed <= 120 && !needs.every((n) => samples[n]); seed++) {
      for (const sample of states(menuKey, seed)) {
        const view = sample.view;
        const key = wanted(view.choice.kind, view);
        if (samples[key]) continue;
        const room = { selfId: sample.who, hostId: 'a', players: view.players.map((p) => ({ id: p.id, name: p.name, connected: true })), game: view };
        // Every check runs for the chooser as a guest and as the host (whose dialog also carries End game).
        for (const asHost of [false, true]) {
          const hostId = asHost ? sample.who : ['a', 'b', 'c'].find((id) => id !== sample.who);
          root.innerHTML = choiceDialog({ ...room, hostId }, view.choice);
          await frame();
          const dialog = root.querySelector('[data-dialog="choice"]');
          const buttons = [...dialog.querySelectorAll('button')];
          const info = { menu: menuKey, seed, kind: view.choice.kind, controls: buttons.length, as: asHost ? 'host' : 'guest' };
          const fail = (message) => failures.push({ ...info, key, message });
          if (!dialog.querySelector('h2[data-autofocus]')) fail('title is not the autofocus target');
          if (!inside(dialog) || dialog.scrollWidth > dialog.clientWidth) fail('dialog wider than the phone');
          const c = view.choice;
          const enabled = (action) => [...dialog.querySelectorAll('[data-action="' + action + '"]:not([disabled])')];
          if (c.kind === 'chopsticks') { if (enabled('choose').length !== c.options.length) fail('chopsticks controls != hand options'); }
          if (c.kind === 'give') { if (enabled('choose').length !== c.options.length) fail('give controls != options'); }
          if (c.kind === 'menu') {
            if (dialog.querySelectorAll('button:not([data-action="end-game"])').length !== c.drawn.length) fail('menu controls != drawn cards');
            if (enabled('choose').length !== c.choosable.length) fail('menu enabled controls != choosable');
            for (const card of c.drawn.filter((x) => x.type === 'menu')) if (!dialog.querySelector('[data-key="' + card.id + '"]').disabled) fail('menu card is orderable');
          }
          if (c.kind === 'copy') {
            if (enabled('choose').length !== c.targets.length) fail('copy controls != targets');
            if (dialog.querySelector('[data-action="toggle-wasabi"]') !== null) fail('copy dialog offers a wasabi toggle; no legal menu can reach it (3 specials needed)');
          }
          if (c.kind === 'takeout') {
            if (enabled('toggle-takeout').length !== c.options.length) fail('takeout controls != options');
            if (!/Keep all/.test(dialog.querySelector('[data-action="confirm-choice"]').textContent)) fail('empty selection must read Keep all');
            const wasabiTiles = c.options.filter((o) => o.onWasabi);
            for (const o of wasabiTiles) {
              const text = dialog.querySelector('[data-key="' + o.id + '"]').lastElementChild.textContent;
              if (!/on wasabi/.test(text)) fail('nigiri on wasabi looks like a bare nigiri: ' + text);
            }
          }
          if (c.kind === 'spoon') {
            const asks = [...dialog.querySelectorAll('[data-action="choose-ask"]')];
            if (asks.length !== c.asks.length) fail('spoon asks != engine asks');
            if (asks.some((b) => b.getBoundingClientRect().height > 60)) fail('ask tiles are oversized');
            const exact = c.asks.filter((a) => a.variant !== undefined).length;
            if (asks.filter((b) => !/^Ask for Any /.test(b.getAttribute('aria-label'))).length !== exact) fail('exact asks missing');
          }
          const sorted = [...dialog.querySelectorAll('[data-action="choose"], [data-action="toggle-takeout"]')].map((b) => b.lastElementChild.textContent);
          if (!asHost) samples[key] = { ...info, options: sorted.length ? sorted : undefined };
          // Only the host can end the game from a mandatory choice.
          const ends = [...dialog.querySelectorAll('[data-action="end-game"]')];
          // The host's control is shown (not hidden by a wrapper) and inside the phone's width.
          const shown = (el) => {
            if (el.getClientRects().length === 0 || getComputedStyle(el).visibility === 'hidden' || !inside(el)) return false;
            // Not clipped away: scrolled into view, a pointer at its centre reaches it.
            el.scrollIntoView({ block: 'center' });
            const r = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
          };
          const ok = asHost ? ends.length === 1 && !ends[0].disabled && shown(ends[0]) : ends.length === 0;
          if (!ok) fail((asHost ? 'host' : 'guest') + ' sees ' + ends.length + ' End game controls');
          // Offline, the host's End game in the choice is disabled.
          if (asHost) {
            connection.isSeated = false;
            root.innerHTML = choiceDialog({ ...room, hostId }, view.choice);
            if (root.querySelector('[data-dialog="choice"] [data-action="end-game"]')?.disabled !== true) fail('offline host can press End game');
            connection.isSeated = true;
          }
        }
      }
    }
  }
  for (const paired of [false, true]) {
    const menu = { ...MENUS.order, specials: ['special-order', 'wasabi'] };
    const g = rigPlayed(newGame(2, menu), 'p1', [
      { spec: 'wasabi', id: 'w', turn: paired ? 1 : 2 },
      { spec: 'nigiri:3', id: 'n', turn: paired ? 2 : 1, ...(paired ? { onWasabi: 'w' } : {}) },
      { spec: 'wasabi', id: 'spare', turn: 3 },
    ].sort((a, b) => a.turn - b.turn));
    const me = getView(rigTurn(g, 4), 'p1').players.find((p) => p.id === 'p1');
    ui.copyId = 'n';
    root.innerHTML = copySelect(me);
    await frame();
    const toggle = root.querySelector('[data-action="toggle-wasabi"]') !== null;
    const selected = root.querySelector('#copy-select')?.value;
    if (selected !== 'n' || toggle !== !paired) failures.push({ kind: 'copy-wasabi', paired, toggle, selected });
    samples[paired ? 'paired-copy' : 'bare-copy'] = { toggle, selected };
  }
  const missing = needs.filter((n) => !samples[n]);
  const result = { viewport: innerWidth, samples, missing, failures };
  if (innerWidth !== 390 || missing.length || failures.length) throw new Error(JSON.stringify(result));
  return result;
}`);
