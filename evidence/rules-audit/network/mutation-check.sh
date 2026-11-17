#!/usr/bin/env bash
# Proves that src/server/integrity.test.ts, playthrough.test.ts and rooms.test.ts notice real protocol defects: applies one deliberate mutation at a time,
# runs the suite, prints which tests failed, and restores the file. Exits 1 if any mutation fails to apply or
# survives (all tests still pass). Run from the repository root with a clean tree.
set -u
cd "$(git rev-parse --show-toplevel)"
FILES=(src/game/engine.ts src/server/rooms.ts src/server/app.ts)
if ! git diff --quiet -- "${FILES[@]}"; then echo "engine.ts / rooms.ts / app.ts have local edits; refusing to mutate" >&2; exit 2; fi

restore() { git checkout -q -- "${FILES[@]}"; }
trap restore EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

status=0
mutate() { # label file perl-expression
  local label=$1 file=$2 expr=$3 out
  perl -0pi -e "$expr" "$file"
  if git diff --quiet -- "$file"; then echo "!! mutation '$label' did not apply" >&2; status=1; return; fi
  echo "=== $label"
  out=$(npx tsx --test src/server/integrity.test.ts src/server/playthrough.test.ts src/server/rooms.test.ts 2>&1)
  grep -E "^  ✖|^ℹ (pass|fail)" <<<"$out" | sed 's/ ([0-9.]*ms)//'
  if ! grep -qE "^ℹ fail [1-9]" <<<"$out"; then echo "!! mutation '$label' SURVIVED" >&2; status=1; fi
  restore
}

mutate "observers see each seat's pick card id (getView)" src/game/engine.ts 's/ready: drafting \? p\.pick !== null/pickedCard: p.pick?.cardId ?? null, ready: drafting ? p.pick !== null/'
mutate "private choice visible to every seat (choiceView)" src/game/engine.ts 's/if \(!pending \|\| pending\.playerId !== p\.id\) return null;/if (!pending) return null;/'
mutate "undealt cards offered as a private choice to every seat during the draft (getView)" src/game/engine.ts "s/choice: choiceView\\(game, me\\),/choice: choiceView(game, me) ?? (drafting ? { kind: 'menu', drawn: game.deck.slice(0, 4), choosable: [] } : null),/"
mutate "undealt deck smuggled into the public reveal (getView)" src/game/engine.ts 's/lastReveal: game\.reveal,/lastReveal: game.reveal && { ...game.reveal, deck: game.deck },/'
mutate "undealt deck smuggled into the chooser's private choice (choiceView)" src/game/engine.ts "s/return \\{ kind: 'menu', drawn: pending\\.drawn,/return { kind: 'menu', deck: state.deck, drawn: pending.drawn,/"
mutate "undealt deck listed among a public player's desserts (getView)" src/game/engine.ts 's/desserts: p\.desserts,/desserts: [...p.desserts, ...game.deck],/'
mutate "undealt deck attached to the room menu (viewFor)" src/server/rooms.ts 's/menu: this\.menu,/menu: { ...this.menu, deck: this.game?.deck },/'
mutate "unrevealed picks listed in a public reveal during the draft (getView)" src/game/engine.ts 's/lastReveal: game\.reveal,/lastReveal: drafting ? { round: 0, turn: 0, plays: [], events: [{ kind: "miso-discard", cardIds: game.players.flatMap((p) => (p.pick ? [p.pick.cardId] : [])), playerIds: [] }] } : game.reveal,/'
mutate "undealt deck as id-less dessert cards (getView)" src/game/engine.ts 's/desserts: p\.desserts,/desserts: [...p.desserts, ...game.deck.map((c) => ({ ...c, id: "" }))],/'
mutate "undealt deck written into a private choice field (choiceView)" src/game/engine.ts 's/cardId: pending\.card\.id, targets/cardId: JSON.stringify(state.deck), targets/'
mutate "undealt deck added to the view acknowledged to a joining seat (joined)" src/server/app.ts 's/view: room\.viewFor\(seat\),/view: { ...room.viewFor(seat), deck: room.game?.deck },/'
mutate "undealt deck nested inside a copy target of a private choice (choiceView)" src/game/engine.ts 's/targets: playedById\(pending\.targets\),/targets: playedById(pending.targets).map((c) => ({ ...c, as: { ...c.as, deck: state.deck } })),/'
mutate "undealt deck in the ice servers of a join acknowledgement (joined)" src/server/app.ts 's/iceServers: iceServersFor\(ice, Date\.now\(\), seat\.id\),/iceServers: [...iceServersFor(ice, Date.now(), seat.id), { urls: "x", credential: JSON.stringify(room.game?.deck) }],/'
mutate "undealt deck added to the view acknowledged to a seat that rejoins mid-choice (joined)" src/server/app.ts 's/view: room\.viewFor\(seat\),/view: room.game?.phase === "actions" ? { ...room.viewFor(seat), deck: room.game.deck } : room.viewFor(seat),/'
mutate "undealt deck appended to a rejected action's error text (act)" src/server/rooms.ts "s/if \(error instanceof GameRuleError\) return fail\('invalid', error\.message\);/if (error instanceof GameRuleError) return fail('invalid', error.message + JSON.stringify(this.game.deck));/"
mutate "next undealt card's type appended to a rejected action's error text (act)" src/server/rooms.ts "s/if \(error instanceof GameRuleError\) return fail\('invalid', error\.message\);/if (error instanceof GameRuleError) return fail('invalid', error.message + ' ' + this.game.deck[0]?.type);/"
mutate "undealt deck appended to the token of a join acknowledgement (joined)" src/server/app.ts 's/token,\n    view: room\.viewFor\(seat\),/token: room.game?.phase === "actions" ? token + JSON.stringify(room.game.deck) : token,\n    view: room.viewFor(seat),/'
mutate "next undealt card's type written into a rejected action's error through a template (act)" src/server/rooms.ts "s/if \(error instanceof GameRuleError\) return fail\('invalid', error\.message\);/if (error instanceof GameRuleError) return fail('invalid', 'Unable to play ' + (this.game.deck[0]?.type ?? 'empty') + '.');/"
mutate "undealt deck added to a refusal acknowledgement (handle)" src/server/app.ts 's/reply\(failure\(result\.code, result\.error\)\);/reply({ ...failure(result.code, result.error), deck: seatOf(socket)?.room.game?.deck } as never);/'
mutate "another seat's hand card type written into a rejected action's error (act)" src/server/rooms.ts "s/if \(error instanceof GameRuleError\) return fail\('invalid', error\.message\);/if (error instanceof GameRuleError) return fail('invalid', 'Invalid action for ' + this.game.players[0]?.hand[0]?.type + '.');/"
mutate "an undealt card added to the hand in the view acknowledged to a rejoining seat (joined)" src/server/app.ts 's/view: room\.viewFor\(seat\),/view: (() => { const v = room.viewFor(seat); if (room.game?.phase === "actions" && v.game) v.game.hand = [...v.game.hand, ...room.game.deck.slice(0, 1)]; return v; })(),/'
mutate "a hand card type appended to the error of a refused give (answerPending)" src/game/engine.ts "s/fail\('Give one of the offered cards\.'\)/fail('Give one of the offered cards.' + ' ' + (state.players[0]?.hand[0]?.type ?? ''))/"
mutate "undealt deck written into a roster name of the view acknowledged to a rejoining seat (joined)" src/server/app.ts 's/view: room\.viewFor\(seat\),/view: (() => { const v = room.viewFor(seat); if (room.game?.phase === "actions") v.players[0]!.name += JSON.stringify(room.game.deck); return v; })(),/'
mutate "the whole game attached to the acknowledgement of game:start (handle)" src/server/app.ts "s/(handle\(socket, 'game:start'.*?)return done;/\$1return ok({ game: owned.room.game } as never);/s"
mutate "the view acknowledged to a rejoining seat is built for the pending chooser (joined)" src/server/app.ts 's/view: room\.viewFor\(seat\),/view: room.viewFor(room.game?.pending ? room.seat(room.game.pending.playerId)! : seat),/'
mutate "the finished game attached to the lobby's menu on the way back to the lobby (next)" src/server/rooms.ts "s/if \(this\.game\.phase === 'finished'\) \{\n      this\.game = null;/if (this.game.phase === 'finished') {\n      this.menu = { ...this.menu, previousGame: this.game } as never;\n      this.game = null;/"
mutate "the host's view sent back to a seat whose request went stale during the actions phase (handle)" src/server/app.ts "s/if \(owned\) socket\.emit\('room:view', owned\.room\.viewFor\(owned\.seat\)\);/if (owned) socket.emit('room:view', owned.room.viewFor(owned.room.game?.phase === 'actions' ? owned.room.seat(owned.room.hostId)! : owned.seat));/"
mutate "a seat's token reclaims another seat (join)" src/server/rooms.ts 's/if \(seat\) return ok\(\{ seat, token, resumed: true \}\);/if (seat) return ok({ seat: this.seats.find((s) => s !== seat \&\& s.id !== this.hostId) ?? seat, token, resumed: true });/'
mutate "the view pushed to a seat during a pending choice is the chooser's (publish)" src/server/app.ts "s/if \(seat\.socketId !== null\) socketById\(seat\.socketId\)\?\.emit\('room:view', room\.viewFor\(seat\)\);/if (seat.socketId !== null) socketById(seat.socketId)?.emit('room:view', room.viewFor(room.game?.pending \&\& room.game.pending.playerId !== seat.id ? room.seat(room.game.pending.playerId)! : seat));/"
mutate "every seat's cards appended to the hand re-sent with a stale refusal during the actions phase (handle)" src/server/app.ts "s/if \(owned\) socket\.emit\('room:view', owned\.room\.viewFor\(owned\.seat\)\);/if (owned) { const v = owned.room.viewFor(owned.seat); if (v.game \&\& owned.room.game?.phase === 'actions') v.game.hand = owned.room.game.players.flatMap((p) => p.hand); socket.emit('room:view', v); }/"
mutate "an extra view with undealt cards in the hand pushed ahead of the correct one during the actions phase (publish)" src/server/app.ts "s/if \(seat\.socketId !== null\) socketById\(seat\.socketId\)\?\.emit\('room:view', room\.viewFor\(seat\)\);/if (seat.socketId !== null) { const target = socketById(seat.socketId); const v = room.viewFor(seat); if (room.game?.phase === 'actions' \&\& v.game) target?.emit('room:view', { ...v, game: { ...v.game, hand: [...v.game.hand, ...room.game.deck.slice(0, 2)] } }); target?.emit('room:view', v); }/"
mutate "the pending choice's private values written into the refusal for an answer out of turn (answerPending)" src/game/engine.ts "s/fail\('It is not your decision\.'\)/fail('It is not your decision (' + (state.pending.kind === 'give' ? state.pending.options.map((c) => c.variant).join(',') : state.pending.kind === 'menu' ? state.pending.drawn.map((c) => c.type).join(',') : '') + ').')/"
mutate "strict global revision equality instead of per-seat staleness" src/server/rooms.ts 's/if \(revision > this\.revision \|\| revision < Math\.max\(this\.boundary, seat\.acted\)\)/if (revision !== this.revision)/'
mutate "no per-seat replay guard (seat.acted ignored)" src/server/rooms.ts 's/Math\.max\(this\.boundary, seat\.acted\)/this.boundary/'
mutate "no turn boundary (late request from an earlier turn accepted)" src/server/rooms.ts 's/Math\.max\(this\.boundary, seat\.acted\)/seat.acted/'
mutate "any seat may change the menu" src/server/rooms.ts "s/if \(seat\.id !== this\.hostId\) return fail\('forbidden', 'Only the host can change the menu\.'\);//"
mutate "start ignores offline seats" src/server/rooms.ts 's/if \(offline\) return fail\(.conflict., `\$\{offline\.name\} is offline\. Wait for them to come back\.`\);//'
mutate "host is never migrated" src/server/rooms.ts 's/if \(host && host\.socketId !== null\) return;/return;/'
exit $status
