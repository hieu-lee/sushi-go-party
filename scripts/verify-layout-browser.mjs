// Prints a browser function that checks the actual UI renderers at phone width.
// Run it in a private dev /healthz page emulated at 390x844 (touch).
// Worst cases: 10-dish hand, 8 bonus utensils, a selected Special Order with long copy
// targets and the wasabi toggle, a copy choice with 8 targets, and the open table-options popover.
import fs from 'node:fs';
import ts from 'typescript';

const source = ts.createSourceFile('main.ts', fs.readFileSync('src/client/main.ts', 'utf8'), ts.ScriptTarget.Latest, true);
const names = [
  'TOTAL_ROUNDS_FALLBACK', 'button', 'dishChip', 'playedLabel', 'askLabel', 'nameOf', 'copyTargets', 'emptyWasabiExists',
  'micButton', 'moreMenu', 'topbar', 'statusPill', 'bonusToggles', 'copySelect', 'dockDraft', 'handList',
  'dialogShell', 'cardButton', 'choiceDialog', 'FOCUSABLE', 'trapTab',
];
const declares = (node, name) =>
  (ts.isFunctionDeclaration(node) && node.name?.text === name) ||
  (ts.isVariableStatement(node) && node.declarationList.declarations.some((d) => ts.isIdentifier(d.name) && d.name.text === name));
const functions = names.map((name) => {
  const node = source.statements.find((n) => declares(n, name));
  if (!node) throw new Error(`Missing renderer: ${name}`);
  return node.getText(source);
}).join('\n');
const compiled = ts.transpileModule(functions, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
process.stdout.write(`async () => {
  const meta = document.createElement('meta');
  meta.name = 'viewport'; meta.content = 'width=device-width, initial-scale=1'; document.head.append(meta);
  await import('/src/client/style.css');
  await document.fonts.ready;
  const { DISHES, dishName } = await import('/src/game/catalog.ts');
  const { escape, icon, dishImage } = await import('/src/client/ui.ts');
  const ui = { covered:false, selected:'so', chopsticks:'b1', spoon:null, copyId:'n0', useWasabi:true, choiceSel:[], moreOpen:true };
  const scene = {};
  ${compiled}
  const frame = () => new Promise(requestAnimationFrame);
  const inside = (el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; };
  const bonus = [1,2,3,4,5].map((n) => ({ id:'b'+n, type:'chopsticks', as:{ type:'chopsticks', order:n } }))
    .concat([6,7,8].map((n) => ({ id:'b'+n, type:'spoon', as:{ type:'spoon', order:n } })));
  const nigiri = ['Squid','Salmon','Egg'].map((_, i) => ({ id:'n'+i, type:'nigiri', variant:i+1, as:{ type:'nigiri', variant:i+1 } }));
  const extra = ['uramaki','temaki','dumpling','green-tea-ice-cream'].map((type, i) => ({ id:'x'+i, type, variant: type==='uramaki'?5:undefined, as:{ type, variant: type==='uramaki'?5:undefined } }));
  const wasabi = { id:'w', type:'wasabi', as:{ type:'wasabi' } };
  const me = { id:'p0', name:'Maki', played:[...bonus, ...nigiri, ...extra, wasabi], desserts:[], score:0, ready:false };
  const hand = Array.from({ length:10 }, (_, i) => i === 0 ? { id:'so', type:'special-order' } : { id:'h'+i, type:'nigiri', variant:2 });
  const game = { phase:'draft', round:2, turn:3, totalRounds:3, myPick:null, hand, players:[me],
    bonuses:{ chopsticks:['b1','b2','b3','b4','b5'], spoon:['b6','b7','b8'] } };
  const room = { selfId:'p0', hostId:'p0', players:[{ id:'p0', name:'Maki', connected:true }], game };
  const voiceState = { status:'on', micEnabled:true };
  document.body.innerHTML = '<div id="ui" class="game-screen"></div>';
  const root = document.getElementById('ui');

  root.innerHTML = topbar(statusPill(game), true, voiceState) + dockDraft(game, me) + handList(game);
  await frame(); await frame();
  const dock = root.querySelector('.game-dock');
  const play = root.querySelector('[data-action="play"]');
  const select = root.querySelector('#copy-select');
  const b = root.querySelector('.a11y-hand button');
  const r = b.getBoundingClientRect();
  const hidden = getComputedStyle(b).pointerEvents === 'none' && document.elementFromPoint(r.x + r.width/2, r.y + r.height/2) !== b;
  b.focus();
  const keyboard = getComputedStyle(b).pointerEvents === 'auto' && getComputedStyle(b.parentElement).opacity === '1';
  const dockResult = {
    toggles: root.querySelectorAll('.bonus-toggle').length,
    playFits: inside(play), selectFits: inside(select), dockFits: inside(dock),
    dockChildrenFit: [...dock.children].every(inside),
    pageNoHorizontalScroll: document.documentElement.scrollWidth <= innerWidth,
    topbarFits: [...root.querySelectorAll('.topbar .round-button, .status-pill')].every(inside),
    morePanelFits: inside(root.querySelector('.more-panel')),
    hidden, keyboard,
  };

  root.innerHTML = choiceDialog(room, { kind:'copy', cardId:'so', targets:[...nigiri, ...extra, wasabi], emptyWasabi:true });
  await frame(); await frame();
  const card = root.querySelector('[data-dialog="choice"]');
  const dialogResult = {
    cards: card.querySelectorAll('[data-action="choose"]').length,
    wasabiToggle: card.querySelector('[data-action="toggle-wasabi"]') !== null,
    dialogFits: inside(card), noHorizontalScroll: card.scrollWidth <= card.clientWidth,
    titleAutofocus: card.querySelector('h2[data-autofocus]') !== null,
  };
  // Shift+Tab from the autofocused title must wrap to the last control, not escape the modal.
  const focusables = [...card.querySelectorAll(FOCUSABLE)];
  card.querySelector('h2').focus();
  trapTab(card, new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, cancelable: true }));
  dialogResult.shiftTabFromTitleWraps = document.activeElement === focusables[focusables.length - 1];
  trapTab(card, new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }));
  dialogResult.tabFromLastWraps = document.activeElement === focusables[0];
  const result = { viewport: innerWidth, dock: dockResult, copyDialog: dialogResult };
  const ok = innerWidth === 390 && dockResult.toggles === 9 && Object.entries(dockResult).every(([k, v]) => k === 'toggles' || v === true)
    && dialogResult.cards === 8 && dialogResult.wasabiToggle && dialogResult.dialogFits && dialogResult.noHorizontalScroll && dialogResult.titleAutofocus
    && dialogResult.shiftTabFromTitleWraps && dialogResult.tabFromLastWraps;
  if (!ok) throw new Error(JSON.stringify(result));
  return result;
}`);
