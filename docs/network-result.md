# Network lane result

Authoritative Socket.IO rooms, session reconnect, typed client connection, browser voice, and the `pnpm play:online` launcher.

## Files

| File | Role |
|---|---|
| `src/shared/limits.ts` | Wire bounds (names, codes, tokens, SDP size). No imports, browser safe. |
| `src/shared/schemas.ts` | zod schemas for every client request; request types are inferred from them. Server only. |
| `src/shared/protocol.ts` | Types only: `RoomView`, `Ack`, `Joined`, typed `ClientToServerEvents` / `ServerToClientEvents`. |
| `src/server/rooms.ts` | `Room` (seats, host, menu, game, revisions) and `RoomRegistry` (codes, caps, sweeping). Pure, no sockets. |
| `src/server/app.ts` | `createSushiServer(options)`: Node http + Socket.IO + Vite middleware (dev) or sirv `dist/` (production). |
| `src/server/index.ts` | Entry used by `pnpm dev` / `pnpm start`. |
| `src/server/ice.ts` | STUN/TURN config from env, expiring TURN credentials. |
| `src/client/connection.ts` | `RoomConnection`: ergonomic client API with token storage and auto-resume. |
| `src/client/voice.ts` | `VoiceChat`: WebRTC audio mesh. |
| `scripts/play-online.mjs` | One-command Cloudflare quick-tunnel hosting. |
| `src/server/rooms.test.ts`, `src/server/voice.test.ts` | Tests (run by `pnpm test:rooms`). |

## Wire protocol

Requests use acknowledgements and answer `{ok:true,...}` or `{ok:false,error,code}`. `code` is one of `invalid | rate-limited | not-found | forbidden | conflict | stale | full | limit` (the client adds `offline | timeout`).

| Event | Payload | Ack extra | Rules |
|---|---|---|---|
| `room:create` | `{name}` | `Joined` | One table per socket. 5 creates burst per address, then 1 per 12 s. |
| `room:join` | `{code,name,token?}` | `Joined` | Valid token reclaims that seat (any phase). Otherwise a new seat, lobby only. Code is case/space/dash insensitive. |
| `room:menu` | `{menu}` | | Host only, no game running. Validated with `validateMenu` for the current player count. |
| `game:start` | `{}` | | Host only, 2-8 humans, all connected, menu valid. Only when no game exists. |
| `game:action` | `{action,revision}` | | See revisions below. |
| `game:next` | `{}` | | Host only. Round end: next round. Game finished: back to the lobby (seats kept) for a rematch with `game:start`. |
| `game:end` | `{revision}` | | Host only, any started game (in progress or finished): back to the lobby with every seat kept. `stale` when `revision` is from before that game started. Seats offline at that moment get the full lobby grace from then. |
| `room:leave` | `{keep?}` | `{seatKept}` | Lobby / finished: seat removed. Mid-game: seat stays reserved for its token. `keep` (what the player confirmed: a reserved seat, or giving it up) is `stale` when a game ending or starting since changed that, and the seat stays as it was. |
| `voice:signal` | `{to,signal}` | | Target must be a connected seat of the same table. |

`Joined = {code, selfId, token, view, iceServers}`. `RoomView.endedBy` is the host seat that ended the last game with `game:end` before it finished; it is `null` after a finished game, and `game:start` clears it, so a reconnecting seat can tell an early end from a normal return to the lobby. Server pushes `room:view` (a personalised `RoomView` to every connected seat after each change), `voice:signal {from,signal}` (`from` is set by the server, never trusted from the payload), `room:replaced` (another socket reclaimed the seat; this socket is closed) and `room:closed` (idle table removed).

### Revisions and stale requests

`revision` counts roster, menu and game changes. A `game:action` is `stale` when it is based on a decision that no longer exists: the turn / round / phase / chooser changed since that revision, or the same seat already acted since it. A simultaneous pick by someone else does not make yours stale, so an 8-player draft does not collide. A stale answer also re-sends the current `room:view` to the sender. Presence flips (online/offline) re-emit the view without bumping `revision`; clients must render every view and not dedupe on `revision`.

### Identity and reconnect

`token` is 32 random bytes (base64url). The server keeps only its SHA-256 and compares in constant time. It is returned in the create/join ack only, never in a `RoomView`, never in a URL. A reconnect with the token reclaims the same seat and hand; the previous socket (if any) gets `room:replaced` and is closed, and its late `disconnect` cannot mark the seat offline. No token, no seat: a started game rejects strangers even when they know the name. Nobody is auto-played: a disconnected seat simply holds the game.

Host: if the host goes offline, the first connected seat becomes host (lobby and in game, so the table cannot be stuck behind an absent host). The old host does not get the role back automatically.

### Bounds

- Max 8 seats, names 1-20 chars (control/invisible characters stripped, unique per table case-insensitively), 500 tables, 2000 sockets, 40 sockets per address.
- Message size 64 KB (larger closes the socket). SDP 16 KB, ICE candidate 2 KB, strict schemas reject extra fields.
- Per socket 40 requests burst / 20 per s (voice: 200 / 100 per s); 200 rate-limit hits disconnect the socket. Failed joins (code guessing) 20 burst then 1 per 3 s per address.
- Offline lobby seats are dropped after 30 s. Tables nobody is connected to are deleted after 30 min; any table without an accepted request for 4 h is closed (`room:closed`). All values are options of `createSushiServer`.
- Address for limits is the socket peer, or `cf-connecting-ip` / `x-forwarded-for` only when the peer is loopback (the local cloudflared).

## Client API (`src/client/connection.ts`)

```ts
const table = new RoomConnection();                 // same-origin; { url } for tests
table.subscribe((s) => render(s));                  // s: {link, view, iceServers, resuming, ended}
const code = new URLSearchParams(location.search).get('room');
if (!code || !(await table.resume(code))) await table.join(code, name);   // or table.create(name)
await table.setMenu(menu); await table.start();
await table.act({ type: 'pick', cardIds: [id] });   // revision of the current view is attached
await table.next();
table.onVoiceSignal(...); table.signal(to, signal); // used by VoiceChat
```

A guest leaving during a game (the seat stays reserved for this token):

```ts
await table.leave(true);
```

The host ending the game shown when the confirmation opened, then leaving the lobby (the seat is released):

```ts
const { code, revision } = table.state.view!;      // captured while seated, when the confirmation opens
await table.endGame({ code, revision });           // refused locally as stale if this tab is now at another table
await table.leave(false);
```

Failures reject with `RequestError` (`.code`, `.message` is user-readable). The token lives in `sessionStorage['sushi:session:<CODE>']` (`sushi:last-room` remembers the code). After a network drop the socket reconnects and silently reclaims the seat (`state.resuming`); if the server no longer honours the token, `state.ended = 'lost'`; `'replaced'` / `'closed'` mirror the server events. `leave()` resolves `{tokenKept}` for the session it releases: whether that session's recovery token was kept. It is kept when the seat stays reserved, and also when the server's answer is unknown (offline, timed out), in which case the server may already have released the seat; it is dropped once the server released it. With no current session (already left) it resolves `{tokenKept: false}` and leaves any saved tokens untouched.

## Voice (`src/client/voice.ts`)

```ts
const voice = new VoiceChat(table);
table.subscribe((s) => voice.update(s.view, s.iceServers));
micButton.onclick = () => (voice.state.status === 'on' ? voice.toggleMic() : voice.enable()); // enable() needs a click
```

Nothing is captured before `enable()` (the consent step, which raises the browser prompt). Status: `off | requesting | on | denied | insecure | unsupported | error`, each with a user-facing `state.message` (insecure = not HTTPS/localhost). Audio-only mesh; each side announces itself with `hello` so peers that did not opt in never get a connection; WebRTC perfect negotiation (polite = lower player id) handles simultaneous offers; ICE restart once on failure; `bye`, leaving the table, or `dispose()` closes connections and stops the microphone. `toggleMic()` mutes by disabling the track while staying connected. `update()` must be called on every connection change so the mesh follows the roster.

TURN for networks where STUN fails: set `TURN_URLS` (comma list) plus either `TURN_USERNAME` + `TURN_CREDENTIAL`, or `TURN_SECRET` (coturn `use-auth-secret`; per-seat credentials expiring after `TURN_TTL_SECONDS`, default 3600). `STUN_URLS` overrides the default `stun:stun.l.google.com:19302`. ICE servers are delivered in the join ack to seated players only, not from a public URL.

## Hosting

- `pnpm dev`: Vite middleware plus sockets on `HOST` (default `127.0.0.1`) : `PORT` (default 5173). Set `HOST=0.0.0.0` to let LAN friends in (voice then needs HTTPS, so prefer the tunnel).
- `pnpm start`: production, serves `dist/` (build first). Responses carry nosniff, no-referrer, frame denial, `Permissions-Policy: microphone=(self)`, and a strict CSP (self scripts/styles/media/images, ws(s) connect). **If the UI loads external fonts or CDNs, extend `PRODUCTION_CSP` in `src/server/app.ts`.**
- Sockets accept same-origin browsers and non-browser clients (no Origin); other origins need `ALLOWED_ORIGINS=https://a.example,...` (also enables CORS for them).
- `pnpm play:online [-- --port=N --no-build --verbose --cloudflared=PATH]`: checks `cloudflared`, runs `pnpm run build`, starts the production server on `127.0.0.1` only, starts `cloudflared tunnel --url`, waits for the public `/healthz`, prints the `https://*.trycloudflare.com` link. Ctrl-C, a crash of either child, or a launcher error stops both children (SIGTERM then SIGKILL after 3 s). The URL changes every run; keep the terminal open while playing.

## Validation

- `pnpm test:rooms`: 27 tests, 3 consecutive full runs green. Real `socket.io-client` sockets against a real server: table creation and token privacy, malformed input, room access (unknown code, full, taken name, started game), one table per socket, host-only rules and menu validation, normal game start with per-seat hidden hands and simultaneous picks, stale and repeated requests, table isolation (events and voice), seat reclaim with duplicate-socket replacement, host migration and lobby grace, leave semantics, idle/abandoned cleanup, rate limits and oversized messages, per-address create and join-failure limits, origin check and `/healthz`, voice relay scoping, a full 3-round game to `finished` and the rematch flow, `RoomConnection` (storage, stale error, forced transport drop and seat resume, reload `resume`, discarded dead tokens), ICE/TURN credentials.
- `voice.test.ts` runs signaling over the real server with the browser media stack faked (glare, opt-in only, late joiner, bye, leaving, denied/insecure/unsupported messages). The fake delivers `negotiationneeded` as a queued task like a browser.
- Real Chromium (Playwright, fake mic device) three-seat check, run by hand with a throwaway script (not shipped): all three seats `connected`, inbound audio packets flowing on every link (about 76 each), mute toggle, one seat leaving voice, forced socket drop with seat and voice intact.
- Launcher run against the real Cloudflare quick tunnel with a stub `dist/`: public URL printed, `/healthz` and the CSP headers visible through it, a Socket.IO table created through the tunnel (polling transport), SIGINT left no child, killing the server with SIGKILL stopped cloudflared too, a missing `cloudflared` prints install help and exits 1.
- `pnpm dev` starts, serves Vite's index and the socket endpoint.
- `tsc --noEmit` is clean for the network files. At the time of the last run the only remaining errors were in `src/client/main.ts` (scene import, other lanes).

## Limits

- Voice is a full mesh: fine for 8 audio-only seats, but it needs the TURN settings behind strict NATs. No speaking indicator or per-peer volume yet.
- Quick tunnels have no uptime guarantee; the host machine must stay awake.
- State is in memory: restarting the server ends every table (clients get `ended: 'lost'`).
- Browser-side reconnect uses socket.io's backoff (1-5 s); a closed laptop lid holds the game until the seat returns.
- Rules errors are relayed only for `GameRuleError`; any other engine exception is logged server-side and answered with a generic message.

## Parent review corrections

A pending microphone permission request is invalidated when voice is disabled, the table is left, or VoiceChat is disposed; any late stream is stopped and late failures do not overwrite newer state. A rejected leave acknowledgement now preserves the seat and credentials and raises RequestError. A lost leave acknowledgement disconnects the local socket while retaining the recovery token. Initial room:view events are ignored until the successful create/join acknowledgement stores credentials, so an unacknowledged seat is never presented as ready. Regression tests fail on the original network snapshot (evidence/network-regressions-red.txt). Parent focused room/voice checks now pass 29 tests. Browser RTP proof is rerunnable using scripts/verify-voice-browser.js and recorded in evidence/voice-browser.json.

A further lost-initial-ack regression now resets the tokenless socket after a create/join timeout, so retrying cannot remain trapped behind an unknown server-side seat. Existing resume tokens are retained. The fault-injection test suppresses a real Socket.IO acknowledgement; it fails before the repair and passes afterward (evidence/establishment-timeout-red.txt).

Voice capture now renews its handshake nonce per successful microphone session, so missed bye messages cannot leave a retained remote peer blocking voice after seat reclaim. The new real-socket regression fails on the prior snapshot (evidence/voice-rejoin-red.txt). Final focused validation: 31 tests pass; strict scoped TypeScript passes; fresh Chromium real RTP, mute, leave and mid-game voice rejoin pass using the retained browser proof script.
