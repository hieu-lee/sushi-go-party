#!/usr/bin/env node
// Extra table seats for the rendered-UI rules verifier (verify-advanced-rules-ui.js).
// Each peer is a real socket client that only uses its own RoomView, like a browser seat.
// It joins a table, then plays every turn preferring bonus cards and answers every pending choice.
//   node scripts/verify-advanced-rules-ui-peers.mjs --url=http://127.0.0.1:5391 --code=ABCDE --peers=2 [--ask=exact|general|mixed|nigiri|type:<dish key>] [--hold=TURN:MS]
// Prints one JSON line when the game finishes (or on timeout): the choice kinds each peer answered,
// every spoon ask it made and what the table did, and any invariant violation it noticed.
import { io } from 'socket.io-client';

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const url = args.url ?? 'http://127.0.0.1:5173';
const code = args.code;
const peers = Number(args.peers ?? 1);
const askMode = args.ask ?? 'mixed';
const timeoutMs = Number(args.timeout ?? 240_000);
// --hold=2:6000 makes this peer wait 6s before committing its draft pick from turn 2 on (lets a browser seat change its pick).
const [holdTurn, holdMs] = (args.hold ?? '0:0').split(':').map(Number);
if (!code) throw new Error('--code is required');

const BONUS = ['special-order', 'chopsticks', 'spoon', 'menu', 'takeout-box'];
const report = { peers: [], violations: [] };

// Public bonus calls (p6 utensils, p13 spoon ask): every view must carry them for every seat, never while drafting,
// and never anything but the ask. `calls` collects "who kind#order[:ask]" strings for the browser seat to be compared to.
function observeCalls(state, view) {
  const game = view.game;
  if (!game) return;
  const label = (id) => game.players.find((p) => p.id === id)?.name ?? id;
  for (const call of game.calls) {
    const ask = call.ask ? `:${call.ask.type}${call.ask.variant ?? ''}` : '';
    state.calls.add(`${label(call.playerId)} ${call.kind}#${call.order}${ask}`);
    if (Object.keys(call).some((k) => !['kind', 'playerId', 'order', 'ask'].includes(k))) report.violations.push({ peer: state.name, error: 'call has a private field' });
  }
  if (game.phase !== 'actions' && game.calls.length > 0) report.violations.push({ peer: state.name, error: `calls listed in ${game.phase}` });
  if (game.phase === 'actions' && game.calls.length === 0) report.violations.push({ peer: state.name, error: 'actions phase without any call' });
  const [head] = game.calls;
  const waiting = game.waitingFor;
  if (head?.kind === 'spoon' && waiting !== head.playerId && !head.ask) {
    report.violations.push({ peer: state.name, error: 'someone else is choosing for a spoon but no ask is public' });
  }
}

function peer(name) {
  const socket = io(url, { transports: ['websocket'] });
  const state = { name, view: null, kinds: new Set(), asks: [], busy: false, seat: 0, answered: 0, calls: new Set() };
  report.peers.push(state);
  const request = (event, payload) =>
    new Promise((resolve) => socket.timeout(8000).emit(event, payload, (err, res) => resolve(err ? { ok: false, error: String(err) } : res)));
  const act = async (action) => {
    state.busy = true;
    const res = await request('game:action', { action, revision: state.view.revision });
    state.busy = false;
    if (!res.ok && res.code !== 'stale') report.violations.push({ peer: name, action: action.type, error: res.error });
    else if (res.ok) state.answered += 1;
    // The server emits the next view before it acknowledges this action, so that view was skipped while busy.
    void step();
  };
  let lastDraftKey = '';
  const step = async () => {
    const room = state.view;
    const game = room?.game;
    if (!game || state.busy) return;
    // Host migrates to a peer if the browser seat drops: keep the table moving.
    if (room.hostId === room.selfId && game.phase === 'round-end') {
      state.busy = true;
      await request('game:next', {});
      state.busy = false;
      return;
    }
    if (game.phase === 'draft' && game.myPick === null && game.hand.length > 0) {
      const key = `${game.round}:${game.turn}`;
      if (key === lastDraftKey) return;
      lastDraftKey = key;
      if (holdTurn > 0 && game.turn >= holdTurn && holdMs > 0) await new Promise((resolve) => setTimeout(resolve, holdMs));
      const me = game.players.find((p) => p.id === room.selfId);
      const first = game.hand.find((c) => BONUS.includes(c.type)) ?? game.hand[0];
      const pick = { type: 'pick', cardIds: [first.id] };
      if (game.bonuses.chopsticks[0] && game.hand.length > 1) pick.chopsticksId = game.bonuses.chopsticks[0];
      else if (game.bonuses.spoon[0]) pick.spoonId = game.bonuses.spoon[0];
      if (first.type === 'special-order') {
        const targets = me.played.filter((c) => c.as.type !== 'menu' && c.as.type !== 'takeout-box');
        if (targets.length) {
          pick.copyId = targets[state.answered % targets.length].id;
          pick.useWasabi = state.answered % 2 === 0;
        }
      }
      await act(pick);
      return;
    }
    const choice = game.choice;
    if (!choice) return;
    state.kinds.add(choice.kind);
    if (choice.kind === 'chopsticks') await act({ type: 'chopsticks', cardId: choice.options[0].id });
    else if (choice.kind === 'menu') await act({ type: 'menu', cardId: choice.choosable[0] });
    else if (choice.kind === 'give') await act({ type: 'give', cardId: choice.options[choice.options.length - 1].id });
    else if (choice.kind === 'copy') await act({ type: 'copy', cardId: choice.targets[0].id, useWasabi: state.answered % 2 === 0 });
    else if (choice.kind === 'takeout') await act({ type: 'takeout', cardIds: choice.options.filter((_, i) => i % 2 === 0).map((c) => c.id) });
    else if (choice.kind === 'spoon') {
      const exact = choice.asks.filter((a) => a.variant !== undefined);
      const general = choice.asks.filter((a) => a.variant === undefined);
      const useExact = askMode === 'exact' || (askMode === 'mixed' && state.asks.length % 2 === 1);
      const pool = useExact && exact.length ? exact : general;
      // 'nigiri': always ask for nigiri in general, so any holder of two variants has to choose (the give choice).
      const ask = askMode === 'nigiri' ? { type: 'nigiri' } : askMode.startsWith('type:') ? { type: askMode.slice(5) } : pool[(state.asks.length * 3) % pool.length];
      state.asks.push(ask);
      await act({ type: 'spoon', ask });
    }
  };
  socket.on('room:view', (view) => {
    state.view = view;
    observeCalls(state, view);
    void step();
  });
  return { socket, state, request };
}

const seats = [];
for (let i = 0; i < peers; i += 1) {
  const p = peer(`Peer${i + 1}`);
  const res = await p.request('room:join', { code, name: `Peer${i + 1}` });
  if (!res.ok) throw new Error(`join failed: ${res.error}`);
  seats.push(p);
}

const done = new Promise((resolve) => {
  const timer = setTimeout(() => resolve('timeout'), timeoutMs);
  const poll = setInterval(() => {
    const finished = seats.every((p) => p.state.view?.game?.phase === 'finished');
    if (finished) {
      clearTimeout(timer);
      clearInterval(poll);
      resolve('finished');
    }
  }, 250);
});
const outcome = await done;
console.log(
  JSON.stringify({
    outcome,
    peers: report.peers.map((p) => ({ name: p.name, kinds: [...p.kinds], asks: p.asks, answered: p.answered, calls: [...p.calls].sort() })),
    violations: report.violations,
  }),
);
for (const p of seats) p.socket.close();
// Non-zero when the table did not finish or a peer saw the server reject one of its actions.
process.exit(outcome === 'finished' && report.violations.length === 0 ? 0 : 1);
