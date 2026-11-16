// Prints a browser function that checks the actual UI renderers at phone width.
// Run it in a private dev /healthz page emulated at 390x844.
import fs from 'node:fs';
import ts from 'typescript';

const source = ts.createSourceFile('main.ts', fs.readFileSync('src/client/main.ts', 'utf8'), ts.ScriptTarget.Latest, true);
const names = ['button', 'playedLabel', 'copyTargets', 'emptyWasabiExists', 'dockDraft', 'handList'];
const functions = names.map(name => {
  const node = source.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name);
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
  const { escape, icon } = await import('/src/client/ui.ts');
  const ui = { covered:false, selected:'n', chopsticks:null, spoon:null, copyId:null, useWasabi:false };
  const scene = {};
  ${compiled}
  const played = ['chopsticks','chopsticks','spoon'].map((type,i)=>({id:'b'+i,type,as:{type,order:type==='spoon'?5:i+1}}));
  const me = { id:'p0',played };
  const hand = Array.from({length:10},(_,i)=>({id:i===0?'n':'h'+i,type:'nigiri',variant:2}));
  const game = { phase:'draft',myPick:null,hand,players:[me],bonuses:{chopsticks:['b0','b1'],spoon:['b2']} };
  const room = { selfId:'p0',game };
  document.body.innerHTML = '<div id="ui"></div>';
  const root = document.getElementById('ui');
  root.innerHTML = dockDraft(room,game,me)+handList(game);
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
  const play = root.querySelector('[data-action="play"]').getBoundingClientRect();
  const b = root.querySelector('.a11y-hand button');
  const r = b.getBoundingClientRect();
  const hidden = getComputedStyle(b).pointerEvents==='none' && document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)!==b;
  b.focus();
  const keyboard = getComputedStyle(b).pointerEvents==='auto' && getComputedStyle(b.parentElement).opacity==='1';
  const result = { viewport:innerWidth, play:{left:play.left,right:play.right}, hidden, keyboard, playFits:play.left>=0&&play.right<=innerWidth };
  if (innerWidth !== 390 || !result.hidden || !result.keyboard || !result.playFits) throw new Error(JSON.stringify(result));
  return result;
}`);
