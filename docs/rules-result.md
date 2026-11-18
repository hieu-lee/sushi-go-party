# Rules lane result

Full base Sushi Go Party! engine in `src/game/**`: 23 dish families, 8 official menus, custom menus, 2-8 players,
all turn effects and exact bonus-action priority. No promos. Source of truth: `references/official-rules-revised.txt` (revised publisher rules), with `references/official-rules.txt` retained as the older edition
(plus the card art pages for the printed priority numbers).

## Files

| File | Purpose |
| --- | --- |
| `src/game/engine.ts` | Public API (below). Also re-exports everything in `catalog.ts`, `actions.ts` and `types.ts`. |
| `src/game/catalog.ts` | `DISHES`, `PRESET_MENUS`, `DEFAULT_MENU`, `validateMenu`, deck/dealing tables, dish keys. |
| `src/game/actions.ts` | zod `actionSchema` and the `Action` type (every payload the client may send). |
| `src/game/scoring.ts` | Pure end-of-round / game-end scoring. |
| `src/game/types.ts` | `GameState` (server only), `GameView` (client), `Card`, `PlayedCard`, ... |
| `src/game/*.test.ts`, `testkit.ts` | Tests (`pnpm test:rules`) and their helpers. |

## API (server imports from `src/game/engine.ts`)

```ts
createGame(players: {id,name}[], menu: Menu, options?: {seed?: number}): GameState
getView(game, playerId): GameView
act(game, playerId, action: unknown): GameState
nextRound(game): GameState
validateMenu(menu: Menu, playerCount: number): string | null   // null = playable
```

* All functions are immutable: they return new state (internally `structuredClone`). `GameState` is plain JSON
  (no Maps/classes), so the server can persist or ship it. Never send `GameState` to a client, only `getView`.
* Illegal input throws `GameRuleError` (extends `Error`, message safe to show the player). State is untouched.
  `act` validates the payload with zod first, so any junk from the wire is fine to pass as `action`.
* `createGame` validates the menu for the table size and throws `GameRuleError`. `seed` is for tests only.
* Call `getView` once per player after every successful `act`/`nextRound`/`createGame`.
* Seating = `players` array order. Hands pass to the next index every turn of every round ("left"). Keep that order
  stable (room seat order); the host does `nextRound` explicitly after `phase === 'round-end'`.
* Extra exports: `PRESET_MENUS: {id,name,tagline,players:{min,max},menu}[]` (8 official menus in rulebook order),
  `presetsForPlayerCount(n)`, `DEFAULT_MENU` (My First Meal, valid for 2-8), `DISHES`, `handSizeFor`, `dessertsForRound`,
  `GameRuleError`, `actionSchema`.

### Menu

`{roll, appetizers[3], specials[2], dessert}` of kebab-case dish keys. Nigiri is always in. Rolls: `maki-roll | temaki |
uramaki`. Appetizers: `tempura sashimi dumpling eel tofu onigiri edamame miso-soup`. Specials: `chopsticks soy-sauce tea menu
spoon special-order takeout-box wasabi`. Desserts: `pudding green-tea-ice-cream fruit`. Limits enforced by
`validateMenu`: spoon and edamame need 3+ players, menu and special-order need 2-6 players, 2-8 players total. `DISHES[key]`
gives `name, category ('nigiri'|'roll'|'appetizer'|'special'|'dessert'), color, colorGroup, scoring (short text), copies,
minPlayers, maxPlayers, variants`.

### Cards (what the 3D / UI lane receives)

`Card = {id, type: DishKey, variant?, order?}`; `type` is the family key from `DISHES`. `variant` per family:

| type | variant |
| --- | --- |
| `nigiri` | 1 egg, 2 salmon, 3 squid (= base points) |
| `maki-roll` | 1, 2, 3 icons |
| `uramaki` | 3, 4, 5 icons |
| `onigiri` | 0 circle, 1 triangle, 2 square, 3 rectangle |
| `fruit` | 0..5 index into `FRUIT_CARD_ICONS` (two icons per card: WW, OO, PP, WO, WP, OP) |
| others | none |

`order` is the printed priority number: chopsticks 1-3, spoon 4-6, menu 7-9, takeout-box 10-12 (copy i of each family).
`PlayedCard = Card & {as: {type, variant?, order?}, flipped, onWasabi?, copying?, turn}`. `type` is the physical card, `as` is
what it counts as (differs only for a special order; render the special-order prop on or beside the copied dish, or
just draw `as.type`). `flipped` = face-down (takeout box): draw a card back. `onWasabi` = id of the wasabi under a nigiri.
Card ids are stable for the whole game (`c1`, `c2`, ...).

## GameView

```ts
{ phase: 'draft'|'actions'|'round-end'|'finished', round, turn, totalRounds: 3, menu,
  hand: Card[],                       // own hand only
  players: {id,name,played: PlayedCard[],desserts: Card[],score,handCount,ready}[],
  choice: ChoiceView | null,          // private pending decision for THIS player
  waitingFor: string | null,          // player the 'actions' phase waits on
  calls: {kind: 'chopsticks'|'spoon'|'menu'|'takeout', playerId, order, ask?}[],  // public bonus calls, resolve order, [0] under way
  myPick: string | null,              // own committed card id (retractable)
  bonuses: {chopsticks: string[], spoon: string[]},  // played bonus cards usable now (draft only)
  deckCount, lastReveal: Reveal | null,
  roundScores: {round, players: {playerId,total,items:{dish,label,points}[]}[]}[],
  dessertScores: {playerId,total,items}[] | null,    // set when finished
  winners: string[] }                 // set when finished (ties possible)
```

`ready`: in `draft` = committed a pick; in `actions` = false only for the player being waited on. No opponent hands,
deck contents, uncommitted picks or other players' menu draws are ever in a view (fuzz-tested). `lastReveal` is the public
record of the latest turn (updated live while `actions` is paused): `plays[]` (`playerId, via: 'pick'|'chopsticks'|'spoon'|'menu', card`)
in play order and `events[]` (`chopsticks`, `spoon {ask, from|null}`, `menu {cardId|null}`, `takeout {flipped}`,
`special-order {copied|null}`, `miso-discard`, `uramaki {place, points}`).

`calls` (p6: utensils are called out as everyone reveals; p13: the spoon request is announced before the holder chooses) is the
public bonus-action line of the turn being resolved, in the order the actions will run: who, which action, its printed
number (a copied utensil carries the copied card's number). It is empty while drafting, so which player will call a utensil
stays as hidden as the pick until the last pick commits. The first entry is under way; a spoon entry gains `ask` once the
user has announced it and keeps it while the holder picks a variant. No card ids, give options, menu draws or the outcome of
the gift are ever part of it (the outcome arrives as the `spoon` event).

## Action payloads (UI contract)

Draft phase (everyone picks at once; the last pick resolves the turn automatically):

| Action | Payload |
| --- | --- |
| Pick | `{type:'pick', cardIds:[handCardId], chopsticksId?, spoonId?, copyId?, useWasabi?}` |
| Retract | `{type:'unpick'}` (only until the last player commits) |

* `cardIds` has exactly one card: the card played normally. Re-sending `pick` replaces the earlier pick.
* `chopsticksId`: call out chopsticks. Use an id from `view.bonuses.chopsticks` (needs 2+ cards in hand). The second card is
  chosen later, see below. `spoonId`: call out spoon, id from `view.bonuses.spoon`. The asked card is chosen later.
  A bonus card is usable only if played on an earlier turn and still face-up. One bonus utensil in total per player per turn; chopsticks and spoon cannot be used together.
* `copyId` is required when the picked card is a special order and you have played cards (the card it points at, chosen
  blind like the physical rule); forbidden otherwise. `useWasabi` (default true): a special order copying a nigiri may sit on
  your empty wasabi.

Actions phase (bonus actions run one at a time in printed-number order, lowest first; ties by seat). When one needs a
decision, `phase === 'actions'`, `waitingFor` is that player and their `view.choice` is set. Answer with:

| `choice.kind` | Meaning | Answer |
| --- | --- | --- |
| `chopsticks` `{options: Card[]}` | pick the second card from hand | `{type:'chopsticks', cardId}` |
| `spoon` `{asks: CardAsk[]}` | announce a card (general `{type}` or exact `{type, variant}`) | `{type:'spoon', ask:{type, variant?}}` |
| `give` `{ask, to, options}` | spoon asked a general type and you hold several variants: choose which to hand to `to` | `{type:'give', cardId}` |
| `menu` `{drawn, choosable}` | 4 private cards (fewer if deck is short); play one that is not a menu | `{type:'menu', cardId}` |
| `copy` `{cardId, targets, emptyWasabi}` | special order played now: pick the played card to copy | `{type:'copy', cardId, useWasabi?}` |
| `takeout` `{options}` | flip any number of earlier-turn cards face-down (worth 2 each) | `{type:'takeout', cardIds: []}` (empty allowed) |

A choice can chain (e.g. menu -> play a special order -> `copy`). When nothing needs a decision the turn resolves
instantly inside the `act` that completed it. After the last card of a round `phase` is `round-end` (host calls
`nextRound`); after round 3 it is `finished` directly, with `dessertScores` and `winners`.

## Rules implemented (all from the rulebook unless listed under interpretations)

* Setup: hand 10/9/8/7 for 2-3/4-5/6-7/8 players; desserts shuffled into the deck 5/3/2 (2-5p) or 7/5/3 (6-8p) per round.
  The dessert pile only supplies those sets; unplayed desserts stay in the main deck, so 2-5 players leave 5 unused.
  Played desserts go aside for game end; everything else is reshuffled each round.
* Simultaneous reveal, hands pass left. Round ends when hands are empty; 3 rounds.
* Nigiri 1/2/3, tripled on wasabi (nigiri must take an empty wasabi). A Special Order may use an empty wasabi only when its copied nigiri is bare (p14). Maki 6/3 or 6/4/2 with 6-8 players, ties share and do not
  hide second place (official example 5,5,3,1 = 6,6,3,0). Temaki +4/-4 (no penalty with 2). Uramaki: 10-icon race 8/5/2
  with simultaneous finishers ranked by icons, tied finishers share the place and skip the next, finishers discard their uramaki
  (special order copies too), one player can win several places; end of round the leader takes the next unclaimed place.
  Tempura, sashimi, dumpling, eel, tofu, onigiri (multiple sets), edamame (max 4 per card), miso soup (2+ in a turn, by anyone,
  incl. via chopsticks/spoon/menu/special order, are immediately discarded before the next bonus choice; discarded soups still count for later soups that turn), soy sauce, tea, wasabi, chopsticks, spoon (variant choice,
  nobody holds it -> discarded), menu (draw 4, not another menu, reshuffle rest), special order (all clarifications in the rulebook
  list incl. copying wasabi, flipped cards, special orders, chopsticks/spoon numbers, desserts), takeout box (previous turns only,
  special orders keep copying what they copied), pudding, green tea ice cream, fruit. Tie-break: most dessert cards, else shared win.
* Priority: chopsticks 1-3, spoon 4-6, menu 7-9, takeout box 10-12 (numbers read from the card art pages). A menu or takeout box
  found through chopsticks/spoon/menu joins the queue at its own number. Special orders carry the number of the card they copy.

## Interpretations (rulebook is silent or ambiguous)

* Deck splits are not in the rulebook, only totals: nigiri 4 egg / 5 salmon / 3 squid, maki 4 each of 1/2/3, uramaki 4 each of
  3/4/5, onigiri 2 per shape, fruit 15 cards as WW,OO,PP x2 and WO,WP,OP x3 (10 of each icon). Totals match the 181-card box.
* Revised publisher rule p6 permits one bonus action card in total per player per turn.
* A flipped nigiri leaves its wasabi empty (can take a later nigiri); a flipped wasabi leaves its nigiri worth base points.
  Flipped cards form one separate color for Tea and Soy Sauce (revised publisher pp12,15). A flipped played dessert scores 2 now and returns to the main deck.
* Special order cannot copy a menu or takeout box still waiting to resolve this turn. Played from hand (first pick) it copies
  a card chosen blind in the pick; via chopsticks/spoon/menu it is chosen on play, as the rulebook says. A special order copying a
  dessert is kept as a dessert for game end (typed as the dessert, id of the special-order card).
* A 4th uramaki finisher after all three places are gone scores nothing and keeps its cards.
* `unpick` (retract before the turn resolves) is an app addition for UX; nothing is revealed before the last commit.
* Chopsticks used when the hand has only one card is rejected (nothing to play). Color groups (tea/soy) are reconstructed from the
  rulebook art: nigiri+wasabi share yellow, every other dish is its own color; the rulebook only fixes the nigiri+wasabi example.

## Validation

`pnpm test:rules` (`tsx --test src/game/*.test.ts`): 122 tests, 0 failures after parent review corrections and public bonus-call coverage. `pnpm check` (tsc) clean for `src/game`.

* `setup.test.ts` menus (8 presets exact, all player-count limits), dealing per table size, hidden info, payload validation.
* `scoring.test.ts` every dish scoring with the rulebook's own examples as literal expected values.
* `turns.test.ts` simultaneous reveal/pass, wasabi, chopsticks, spoon (variant choice, order of search, discard), menu, takeout box,
  special order (every clarification).
* `rounds.test.ts` miso, uramaki race/ties/places, exact bonus priority across seats, round transition (card conservation,
  desserts), winner and tie-breaks.
* `fuzz.test.ts` random legal bots (through `getView` + `act` only) play all presets and 3 extra menus at every legal table size,
  checking card conservation, equal hand sizes, no hidden-card leaks in any view, scores equal their breakdown, and that every
  bonus action actually fired.

## Limits

* Engine is complete; nothing is stubbed. Ids/seat order, networking, reconnect, idle handling and host checks are the server's job.
* A game stuck waiting on a disconnected player's `choice` needs a server policy (the engine never auto-picks).
* Dish colors are hex approximations from the rulebook art, deck splits per variant are reconstructed (see above).

## Parent review corrections

Three independent Codex reviews found that the older PDF omitted later clarifications. The revised publisher PDF (https://m.media-amazon.com/images/I/B1lSYxH1W1L.pdf) is saved alongside it. The engine now permits one bonus action card total per player per turn and counts flipped Takeout cards as one separate color for Tea and Soy Sauce. Two-player tied Temaki/Pudding leaders receive the full award with no fewest penalty. Temaki scoring receives the selected roll family so this award never appears in games without Temaki. Regression checks fail on the original rules snapshot; see evidence/review-regressions-red.txt.
