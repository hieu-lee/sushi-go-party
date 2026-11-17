// Lightweight socket peers for scene checks: one real 3D browser seat plays against N headless seats, so only one
// GPU scene runs at a time. Run: pnpm exec tsx scripts/scene-peers.ts --url=http://127.0.0.1:PORT --peers=7
//   --host          a peer creates the table and prints `PEERS_ROOM <code>`; open /?room=<code> in the browser seat
//   --code=CODE     join an existing table instead (the browser seat hosts)
//   --menu=ID       preset menu id (host only), --start=N  host starts once N seats are taken
//   --delay=MS      think time before each pick (default 300), --prefer=a,b  dish keys picked first when offered
//   --next=MS       host advances rounds this long after a round ends (default 1500), --games=N rematches (default 1)
// Peers answer every choice with their first option and never wait on animations. Prints PEERS_DONE when finished.
import { PRESET_MENUS } from '../src/game/catalog';
import type { Card, GameView } from '../src/game/types';
import { RoomConnection } from '../src/client/connection';

const arg = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const flag = (name: string): boolean => process.argv.includes(`--${name}`);
const url = arg('url') ?? 'http://127.0.0.1:5173';
const peers = Number(arg('peers') ?? 1);
const delay = Number(arg('delay') ?? 300);
const nextDelay = Number(arg('next') ?? 1500);
const prefer = (arg('prefer') ?? '').split(',').filter(Boolean);
const games = Number(arg('games') ?? 1);
const memory = (): { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void } => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};

const choose = (hand: Card[]): Card | undefined => {
  for (const type of prefer) {
    const hit = hand.find((c) => c.type === type);
    if (hit) return hit;
  }
  return hand[0];
};

/** Pick `card`; a special order copies the first played card it may (the rules require a copy target when there is one). */
const pick = (game: GameView, selfId: string, card: Card): unknown => {
  const target = card.type === 'special-order'
    ? game.players.find((p) => p.id === selfId)?.played.find((c) => c.as.type !== 'menu' && c.as.type !== 'takeout-box')
    : undefined;
  return { type: 'pick', cardIds: [card.id], ...(target ? { copyId: target.id } : {}) };
};

function answer(game: GameView): unknown {
  const c = game.choice;
  if (!c) return null;
  switch (c.kind) {
    case 'chopsticks': return { type: 'chopsticks', cardId: choose(c.options)?.id ?? c.options[0]?.id };
    case 'spoon': return { type: 'spoon', ask: c.asks[0] };
    case 'menu': return { type: 'menu', cardId: c.choosable[0] };
    case 'copy': return { type: 'copy', cardId: c.targets[0]?.id };
    case 'takeout': return { type: 'takeout', cardIds: c.options.slice(0, 1).map((o) => o.id) };
    case 'give': return { type: 'give', cardId: c.options[0]?.id };
  }
}

async function main(): Promise<void> {
  const seats = Array.from({ length: peers }, () => new RoomConnection({ url, storage: memory(), requestTimeoutMs: 20000 }));
  const host = flag('host');
  let code = arg('code');
  if (host) {
    const view = await seats[0]!.create('Peer 1');
    code = view.code;
    console.log(`PEERS_ROOM ${code}`);
  }
  if (!code) throw new Error('Pass --host or --code=CODE');
  for (let i = host ? 1 : 0; i < seats.length; i++) await seats[i]!.join(code, `Peer ${i + 1}`);
  const startAt = Number(arg('start') ?? peers + 1);
  let finished = 0;
  let lastGame: GameView | null = null;
  const done = new Promise<void>((resolve) => {
    seats.forEach((seat, i) => {
      let lastKey = '';
      let busy = false;
      const later = (ms: number, task: () => Promise<void>): void => {
        busy = true;
        setTimeout(() => {
          task()
            .catch((e: unknown) => console.error(`peer ${i + 1}:`, e instanceof Error ? e.message : e))
            .finally(() => {
              busy = false;
              lastKey = '';
              tick();
            });
        }, ms);
      };
      const tick = (): void => {
        const view = seat.state.view;
        const game = view?.game ?? null;
        if (i === 0) lastGame = game;
        if (!view || busy) return;
        const key = `${view.revision}:${view.players.length}:${game?.phase}:${game?.round}:${game?.turn}:${game?.myPick}:${game?.choice?.kind}`;
        if (key === lastKey) return;
        lastKey = key;
        if (!game) {
          if (host && i === 0 && view.players.length >= startAt && finished < games) later(400, async () => {
            const menu = PRESET_MENUS.find((p) => p.id === arg('menu'))?.menu;
            if (menu) await seat.setMenu(menu);
            await seat.start();
          });
          return;
        }
        if (game.phase === 'draft' && game.myPick === null && game.hand.length > 0) {
          const card = choose(game.hand);
          if (card) later(delay, () => seat.act(pick(game, view.selfId, card)));
        } else if (game.phase === 'actions' && game.choice) {
          const action = answer(game);
          later(delay, () => seat.act(action));
        } else if (game.phase === 'round-end' && host && i === 0) {
          later(nextDelay, () => seat.next());
        } else if (game.phase === 'finished' && i === 0) {
          finished += 1;
          console.log(`PEERS_GAME_OVER ${finished} ${JSON.stringify(game.players.map((p) => [p.name, p.score, p.desserts.length]))}`);
          if (finished >= games) resolve();
          else if (host) later(nextDelay, () => seat.next());
        }
      };
      seat.subscribe(tick);
      tick();
    });
  });
  const stop = (): void => {
    for (const s of seats) s.dispose();
  };
  process.on('SIGTERM', () => { stop(); process.exit(0); });
  process.on('SIGINT', () => { stop(); process.exit(0); });
  await done;
  console.log(`PEERS_DONE ${JSON.stringify((lastGame as GameView | null)?.players.map((p) => p.score) ?? [])}`);
  stop();
  process.exit(0);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
