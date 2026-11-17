// Prints a browser function that renders the shipped seat bar and waiting dock (src/client/main.ts) on real engine
// states and compares them with the public `calls` of each seat's GameView (p6 utensils called out, p13 spoon ask).
// Run it in a private dev /healthz page emulated at 390x844 (touch), through a task-owned browser page:
//   node scripts/verify-public-calls-browser.mjs > "$OUT/fn.js"   (then evaluate the printed async function)
// Scenarios: reveal with three declared utensils (p3 chopsticks 1, p1 chopsticks 3, p2 spoon 5) seen from every seat;
// a private give pause, a draft view, eight reachable seats, adjacent double calls and a literal maki-roll request.
import fs from 'node:fs';
import ts from 'typescript';

const source = ts.createSourceFile('main.ts', fs.readFileSync('src/client/main.ts', 'utf8'), ts.ScriptTarget.Latest, true);
const names = ['button', 'askLabel', 'nameOf', 'CALL_ICON', 'CALL_DISH', 'callAction', 'callText', 'seatbar', 'dockWaiting', 'revealSeatFocus'];
const declares = (node, name) =>
  (ts.isFunctionDeclaration(node) && node.name?.text === name) ||
  (ts.isVariableStatement(node) && node.declarationList.declarations.some((d) => ts.isIdentifier(d.name) && d.name.text === name));
const functions = names
  .map((name) => {
    const node = source.statements.find((n) => declares(n, name));
    if (!node && name === 'revealSeatFocus') return ''; // Let the pre-fix renderer reach the clipping assertions.
    if (!node) throw new Error(`Missing renderer: ${name}`);
    return node.getText(source);
  })
  .join('\n');
const compiled = ts.transpileModule(functions, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

process.stdout.write(`async () => {
  const meta = document.createElement('meta');
  meta.name = 'viewport'; meta.content = 'width=device-width, initial-scale=1'; document.head.append(meta);
  await import('/src/client/style.css');
  await document.fonts.ready;
  const { DISHES, dishName, PRESET_MENUS } = await import('/src/game/catalog.ts');
  const { act, getView } = await import('/src/game/engine.ts');
  const kit = await import('/src/game/testkit.ts');
  const { escape, icon, dishImage, avatar } = await import('/src/client/ui.ts');
  const ui = { busy: false };
  ${compiled}

  const BANQUET = PRESET_MENUS[6].menu;
  const frame = () => new Promise(requestAnimationFrame);
  document.body.innerHTML = '<div id="ui" class="game-screen"></div>';
  const root = document.getElementById('ui');
  if (typeof revealSeatFocus === 'function') root.addEventListener('focusin', revealSeatFocus);
  const failures = [];
  const shots = [];
  const rails = [];

  function utensilTurn(seats, menu = BANQUET) {
    let g = kit.newGame(seats, menu);
    const hands = {};
    for (let i = 1; i <= seats; i++) hands['p' + i] = ['tempura', 'nigiri:1', 'nigiri:3', 'nigiri:2'];
    g = kit.rig(g, hands);
    return g;
  }
  const show = async (label, game, viewerId) => {
    const view = getView(game, viewerId);
    const room = { selfId: viewerId, hostId: 'p1', players: view.players.map((p) => ({ id: p.id, name: p.name, connected: true })), game: view };
    root.innerHTML = seatbar(room, view) + dockWaiting(room, view);
    await frame();
    await document.fonts.ready;
    const fail = (message) => failures.push({ label, viewer: viewerId, message });
    const calls = view.calls;
    const rail = root.querySelector('.seatbar');
    const railBox = rail.getBoundingClientRect();
    const railStyle = getComputedStyle(rail);
    const clipsX = railStyle.overflowX !== 'visible', clipsY = railStyle.overflowY !== 'visible';
    const fits = (r) => r.left >= (clipsX ? Math.max(0, railBox.left) : 0) - 0.5 && r.right <= (clipsX ? Math.min(innerWidth, railBox.right) : innerWidth) + 0.5 && r.top >= (clipsY ? railBox.top : 0) - 0.5 && r.bottom <= (clipsY ? Math.min(innerHeight, railBox.bottom) : innerHeight) + 0.5;
    for (const p of view.players) {
      const seat = root.querySelector('.seat[data-key="' + p.id + '"]');
      seat.focus();
      await frame();
      if (!fits(seat.getBoundingClientRect())) fail(p.id + ' is not reachable by focusing its seat');
      const badges = [...seat.querySelectorAll('.seat-call')];
      const expected = calls.filter((c) => c.playerId === p.id);
      if (badges.length !== expected.length) fail(p.id + ' shows ' + badges.length + ' badges, engine has ' + expected.length);
      expected.forEach((c, i) => {
        const b = badges[i];
        if (!b) return;
        if (b.querySelector('b').textContent !== String(c.order)) fail(p.id + ' badge number != printed order ' + c.order);
        if (b.classList.contains('active') !== (c === calls[0])) fail(p.id + ' active badge is not the first call');
        if (!seat.getAttribute('aria-label').includes(callAction(c))) fail(p.id + ' seat label lacks ' + callAction(c));
        const bounds = b.getBoundingClientRect();
        if (!fits(bounds)) fail(p.id + ' badge is clipped after focusing its seat');
        if (clipsX || clipsY) {
          const corners = [[bounds.left + 4, bounds.top + 4], [bounds.right - 4, bounds.top + 4], [bounds.left + 4, bounds.bottom - 4], [bounds.right - 4, bounds.bottom - 4]];
          if (corners.some(([x, y]) => !rail.contains(document.elementFromPoint(x, y)))) fail(p.id + ' badge is cropped by the rounded scrollport');
        }
      });
    }
    rails.push({ label, viewer: viewerId, seats: view.players.length, width: rail.clientWidth, scrollWidth: rail.scrollWidth });
    const dock = root.querySelector('.game-dock.quiet');
    if (dock) {
      const look = getComputedStyle(dock);
      if (look.backgroundColor === 'rgba(0, 0, 0, 0)' || look.borderTopWidth === '0px') fail('waiting dock lost its backing (the icon must not make it look like a lone button): ' + look.backgroundColor + ' ' + look.borderTopWidth);
      const d = dock.getBoundingClientRect();
      if (d.left < railBox.right && d.right > railBox.left && d.top < railBox.bottom && d.bottom > railBox.top) fail('waiting dock overlaps the seat rail');
    }
    const text = dock?.textContent.replace(/\\s+/g, ' ').trim() ?? '';
    // Badges sit below their own seat (the reveal effect pops dishes above the avatars) and never touch each other.
    const all = [...root.querySelectorAll('.seat-call')].map((el) => ({ el, box: el.getBoundingClientRect(), seat: el.closest('.seat') }));
    for (const { box, seat } of all) if (box.top < seat.getBoundingClientRect().bottom - 0.5) fail(seat.dataset.key + ' badge is not below its seat');
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i].box, b = all[j].box;
        if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) fail(all[i].el.title + ' overlaps ' + all[j].el.title);
      }
    shots.push({ label, viewer: viewerId, badges: [...root.querySelectorAll('.seat-call')].map((b) => b.title), dock: text });
    return { view, text };
  };

  // 1. Reveal: everything declared is public to every seat at once; nothing about cards.
  let g = utensilTurn(4);
  g = kit.rigPlayed(g, 'p1', [{ spec: 'chopsticks#3', id: 'c3' }]);
  g = kit.rigPlayed(g, 'p2', [{ spec: 'spoon#5', id: 's5' }]);
  g = kit.rigPlayed(g, 'p3', [{ spec: 'chopsticks#1', id: 'c1' }]);
  g = kit.rigTurn(g, 2);
  g = kit.pick(g, 'p1', 'tempura', { chopsticks: true });
  g = kit.pick(g, 'p2', 'nigiri:1', { spoon: true });
  g = kit.pick(g, 'p3', 'tempura', { chopsticks: true });
  const draft = await show('draft: nothing declared', g, 'p4');
  if (draft.view.calls.length !== 0) failures.push({ label: 'draft', message: 'calls listed while drafting' });
  g = kit.pick(g, 'p4', 'tempura');
  for (const id of ['p1', 'p2', 'p3', 'p4']) {
    const { view, text } = await show('reveal', g, id);
    if (view.calls.length !== 3) failures.push({ label: 'reveal', viewer: id, message: 'expected three calls' });
    if (id !== 'p3' && !/is choosing/.test(text)) failures.push({ label: 'reveal', viewer: id, message: 'no waiting dock: ' + text });
  }
  g = kit.chop(g, 'p3', 'nigiri:2');
  g = kit.chop(g, 'p1', 'nigiri:2');

  // 2. Spoon give pause: the holder p4 picks the variant, everyone else knows what was asked.
  const spoonTurn = kit.ask(g, 'p2', { type: 'nigiri' });
  if (spoonTurn.pending?.kind !== 'give') failures.push({ label: 'setup', message: 'expected a give pause, got ' + spoonTurn.pending?.kind });
  else {
    const holder = spoonTurn.pending.playerId;
    for (const id of ['p1', 'p2', 'p4']) {
      const { text, view } = await show('give pause', spoonTurn, id);
      if (!text.includes('asks for Any Nigiri') || !text.includes('is choosing')) failures.push({ label: 'give pause', viewer: id, message: 'dock lacks the ask: ' + text });
      if (view.choice !== null) failures.push({ label: 'give pause', viewer: id, message: 'observer has a private choice' });
      const holderOnly = spoonTurn.pending.options.map((c) => c.id);
      if (holderOnly.some((cardId) => JSON.stringify(view).includes('"' + cardId + '"'))) failures.push({ label: 'give pause', viewer: id, message: 'view leaks the give options' });
    }
    const mine = await show('give pause', spoonTurn, holder);
    if (mine.text !== '') failures.push({ label: 'give pause', viewer: holder, message: 'holder dock is not empty (dialog owns the screen): ' + mine.text });
  }

  // 3. Eight seats with the three physical chopsticks and three spoons, including the final seat's call.
  let big = utensilTurn(8);
  for (let i = 1; i <= 3; i++) big = kit.rigPlayed(big, 'p' + i, [{ spec: 'chopsticks#' + i, id: 'cc' + i }]);
  for (let i = 6; i <= 8; i++) big = kit.rigPlayed(big, 'p' + i, [{ spec: 'spoon#' + (i - 2), id: 'ss' + i }]);
  big = kit.rigTurn(big, 2);
  for (let i = 1; i <= 8; i++) big = kit.pick(big, 'p' + i, 'tempura', i <= 3 ? { chopsticks: true } : i >= 6 ? { spoon: true } : {});
  const eight = await show('eight seats', big, 'p5');
  if (eight.view.calls.length !== 6) failures.push({ label: 'eight seats', message: 'expected six calls' });

  // 4. Adjacent seats that each call chopsticks and play a takeout box: two badges per seat must not collide.
  let pairs = utensilTurn(8, { ...BANQUET, specials: ['chopsticks', 'takeout-box'] });
  const stickHands = {};
  for (const [index, i] of [1, 2, 8].entries()) {
    pairs = kit.rigPlayed(pairs, 'p' + i, [{ spec: 'chopsticks#' + (index + 1), id: 'cp' + i }]);
    stickHands['p' + i] = ['takeout-box#' + (10 + index), 'nigiri:1', 'nigiri:2'];
  }
  pairs = kit.rigTurn(kit.rig(pairs, stickHands), 2);
  for (let i = 1; i <= 8; i++) pairs = kit.pick(pairs, 'p' + i, stickHands['p' + i] ? 'takeout-box' : 'tempura', stickHands['p' + i] ? { chopsticks: true } : {});
  const adjacent = await show('adjacent double calls', pairs, 'p1');
  if (adjacent.view.calls.length !== 6) failures.push({ label: 'adjacent double calls', message: 'expected six calls, got ' + adjacent.view.calls.length });

  // 5. A request that is not nigiri: the literal text must follow the ask (guards a hard-coded label).
  let maki = kit.rig(kit.newGame(3, BANQUET), { p1: ['tempura', 'nigiri:1'], p2: ['nigiri:2', 'maki-roll:1', 'maki-roll:3'], p3: ['nigiri:1', 'nigiri:3'] });
  maki = kit.rigTurn(kit.rigPlayed(maki, 'p1', [{ spec: 'spoon#4', id: 'sp4' }]), 2);
  maki = kit.ask(kit.pick(kit.pick(kit.pick(maki, 'p1', 'tempura', { spoon: true }), 'p2', 'nigiri:2'), 'p3', 'nigiri:1'), 'p1', { type: 'maki-roll' });
  if (maki.pending?.kind !== 'give') failures.push({ label: 'maki give pause', message: 'expected a give pause' });
  for (const id of ['p1', 'p3']) {
    const { text } = await show('maki give pause', maki, id);
    if (text !== 'Player 1 asks for Any Maki Roll. Player 2 is choosing…') failures.push({ label: 'maki give pause', viewer: id, message: 'dock text: ' + text });
    if (root.querySelector('.seat-call').title !== 'Player 1 asks for Any Maki Roll with Spoon 4') failures.push({ label: 'maki give pause', viewer: id, message: 'badge title: ' + root.querySelector('.seat-call').title });
  }

  window.__pbc = { show, states: { reveal: g, spoonTurn, big, pairs } };
  const result = { viewport: innerWidth, shots, rails, failures };
  if (failures.length) throw new Error(JSON.stringify(result));
  return result;
}`);
