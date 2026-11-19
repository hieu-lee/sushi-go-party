// Prints a browser function that checks the actual UI renderers at phone width.
// Run it in a private dev /healthz page emulated at 390x844 (touch).
// Worst cases: 10-dish hand, 8 bonus utensils, a selected Special Order with long copy
// targets and the wasabi toggle, a copy choice with 8 targets, and the open table-options popover.
import fs from 'node:fs';
import ts from 'typescript';

const source = ts.createSourceFile('main.ts', fs.readFileSync('src/client/main.ts', 'utf8'), ts.ScriptTarget.Latest, true);
const names = [
  'TOTAL_ROUNDS_FALLBACK', 'button', 'dishChip', 'playedLabel', 'cardLabel', 'askLabel', 'nameOf', 'copyTargets', 'emptyWasabiExists',
  'canEndGame', 'micButton', 'soundToggle', 'canFullscreen', 'fullscreenToggle', 'moreMenu', 'topbar', 'statusPill', 'bonusToggles', 'copySelect', 'dockDraft', 'handList', 'gameScreen',
  'canConfirmEnd', 'endDialog', 'dialogShell', 'cardButton', 'choiceKeyOf', 'choiceIdentity', 'choiceDialog', 'FOCUSABLE', 'trapTab',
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
  await import('/src/client/score-animation.css');
  await document.fonts.ready;
  const { DISHES, dishName } = await import('/src/game/catalog.ts');
  const { escape, icon, dishImage } = await import('/src/client/ui.ts');
  const ui = { covered:false, selected:'so', chopsticks:'b1', spoon:null, copyId:'n0', useWasabi:true, choiceSel:[], moreOpen:true, busy:false };
  // The End game confirmation while its request is out.
  let ending = true;
  const connection = { isSeated: true };
  const scene = {};
  const sfx = { muted: false };
  // gameScreen's other regions are not under test here.
  const region = (html) => ({ html });
  const seatbar = () => region('');
  const dockWaiting = () => '';
  const lookHint = () => '';
  const platesSummary = () => '';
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
  const game = { phase:'draft', round:2, turn:3, totalRounds:3, myPick:null, hand, players:[me], calls:[],
    bonuses:{ chopsticks:['b1','b2','b3','b4','b5'], spoon:['b6','b7','b8'] } };
  const room = { selfId:'p0', hostId:'p0', players:[{ id:'p0', name:'Maki', connected:true }], game };
  const voiceState = { status:'on', micEnabled:true };
  document.body.innerHTML = '<div id="ui" class="game-screen"></div>';
  const root = document.getElementById('ui');

  // Who sees End game in Table options: the host during play only, never a guest or the final scores.
  const endOffered = (r, g) => { root.innerHTML = gameScreen(r, g, voiceState)[0].html; return root.querySelectorAll('.more-panel [data-action="end-game"]').length; };
  // Offline (the seat not held), the host's End game is shown but disabled.
  connection.isSeated = false;
  root.innerHTML = gameScreen(room, game, voiceState)[0].html;
  const offlineEndDisabled = root.querySelector('.more-panel [data-action="end-game"]')?.disabled === true;
  connection.isSeated = true;
  const endFor = { host: endOffered(room, game), guest: (() => { const nori = { ...me, id: 'p1', name: 'Nori' }; const g = { ...game, players: [me, nori] }; return endOffered({ ...room, selfId: 'p1', players: [...room.players, { id: 'p1', name: 'Nori', connected: true }], game: g }, g); })(), finished: (() => { const done = { ...game, phase: 'finished' }; return endOffered({ ...room, game: done }, done); })() };
  // The host's variant: Table options carries End game.
  root.innerHTML = topbar(statusPill(game), true, voiceState, canEndGame(room, game)) + dockDraft(game, me) + handList(game);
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

    endOnlyForHostInPlay: endFor.host === 1 && endFor.guest === 0 && endFor.finished === 0,
    offlineEndDisabled,
    endGameFits: (() => {
      const ends = [...root.querySelectorAll('.more-panel [data-action="end-game"]')];
      const end = ends[0];
      if (ends.length !== 1 || end.disabled) return false;
      const r = end.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && inside(end) && end.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    })(),
    hidden, keyboard,
  };

  // A 190 px tall window (a landscape phone): the host's four-row Table options scroll, and Leave table stays reachable.
  const short = document.createElement('iframe');
  short.style.cssText = 'position:fixed;left:0;top:0;width:390px;height:190px;border:0';
  document.body.append(short);
  const sdoc = short.contentDocument;
  for (const sheet of document.querySelectorAll('style, link[rel="stylesheet"]')) sdoc.head.append(sheet.cloneNode(true));
  sdoc.body.innerHTML = '<div id="ui" class="game-screen">' + topbar(statusPill(game), true, voiceState, canEndGame(room, game)) + '</div>';
  await frame(); await frame();
  const leaveRow = sdoc.querySelector('.more-panel [data-action="leave"]');
  leaveRow.scrollIntoView({ block: 'center' });
  const lr = leaveRow.getBoundingClientRect();
  // Scrollable by the player too (wheel and touch), not only by scrollIntoView: it overflows and allows scrolling.
  const shortPanel = sdoc.querySelector('.more-panel');
  const userScrolls = ['auto', 'scroll'].includes(sdoc.defaultView.getComputedStyle(shortPanel).overflowY) && shortPanel.scrollHeight > shortPanel.clientHeight;
  dockResult.shortPanelReachesLeave = userScrolls && sdoc.querySelectorAll('.more-panel button').length === 4 && lr.bottom <= 190
    && leaveRow.contains(sdoc.elementFromPoint(lr.left + lr.width / 2, lr.top + lr.height / 2));
  short.remove();

  root.innerHTML = choiceDialog(room, { kind:'copy', cardId:'so', targets:[...nigiri, ...extra, wasabi], emptyWasabi:true });
  await frame(); await frame();
  const card = root.querySelector('[data-dialog="choice"]');
  const dialogResult = {
    cards: card.querySelectorAll('[data-action="choose"]').length,
    dialogFits: inside(card), noHorizontalScroll: card.scrollWidth <= card.clientWidth,
    titleAutofocus: card.querySelector('h2[data-autofocus]') !== null,
  };
  // Shift+Tab from the autofocused title must wrap to the last control, not escape the modal.
  const focusables = [...card.querySelectorAll(FOCUSABLE)];
  card.querySelector('h2').focus();
  trapTab(card, new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, cancelable: true }));
  // The host's End game footer is the last stop (named, not derived from FOCUSABLE, so a selector that skipped it fails).
  dialogResult.shiftTabFromTitleWraps = document.activeElement === focusables[focusables.length - 1] && document.activeElement?.matches('[data-action="end-game"]');
  trapTab(card, new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }));
  dialogResult.tabFromLastWraps = document.activeElement === focusables[0] && document.activeElement?.matches('[data-action="choose"][data-key="n0"]');
  // Before it is sent: Confirm only from a seated, idle client (not while a pick is out, not offline).
  const confirmEnabled = (busy, seated) => {
    ending = false;
    ui.busy = busy;
    connection.isSeated = seated;
    root.innerHTML = endDialog();
    return !root.querySelector('[data-action="confirm-end"]').disabled;
  };
  dialogResult.confirmOnlyWhenIdleAndSeated = confirmEnabled(false, true) && !confirmEnabled(true, true) && !confirmEnabled(false, false);
  ui.busy = false;
  connection.isSeated = true;
  ending = true;
  // A dialog whose every control is disabled (End game while its request is out): Tab either way stays on the title.
  root.innerHTML = endDialog();
  const pending = root.querySelector('[data-dialog="end"]');
  // Nothing in it can be used meanwhile: both buttons disabled, no close button or backdrop action.
  const keep = pending.querySelector('[data-action="cancel-end"]');
  const confirm = pending.querySelector('[data-action="confirm-end"]');
  dialogResult.pendingEndLocked = keep !== null && confirm !== null && keep.disabled && confirm.disabled && /Ending…/.test(confirm.textContent)
    && pending.querySelector('h2')?.textContent === 'Ending the game…'
    && root.querySelector('.dialog-close, .modal-shade[data-action]') === null;
  const pendingTitle = pending.querySelector('h2');
  // From the title, and from outside (a click on the backdrop left focus on the page).
  const trapped = [[false, true], [true, true], [false, false], [true, false]].every(([shiftKey, fromTitle]) => {
    if (fromTitle) pendingTitle.focus();
    else document.activeElement?.blur();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, cancelable: true });
    trapTab(pending, tab);
    return tab.defaultPrevented && document.activeElement === pendingTitle;
  });
  dialogResult.disabledDialogKeepsTab = trapped;
  const result = { viewport: innerWidth, dock: dockResult, copyDialog: dialogResult };
  const ok = innerWidth === 390 && dockResult.toggles === 9 && Object.entries(dockResult).every(([k, v]) => k === 'toggles' || v === true)
    && dialogResult.cards === 8 && dialogResult.dialogFits && dialogResult.noHorizontalScroll && dialogResult.titleAutofocus
    && dialogResult.shiftTabFromTitleWraps && dialogResult.tabFromLastWraps && dialogResult.disabledDialogKeepsTab && dialogResult.pendingEndLocked && dialogResult.confirmOnlyWhenIdleAndSeated;
  if (!ok) throw new Error(JSON.stringify(result));
  return result;
}`);
