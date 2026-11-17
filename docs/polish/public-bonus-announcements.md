# Public bonus announcements

Base `6bbcf2d`, lane `hieu-lee/public-bonus-announcements`. Authority is the publisher rulebook only
(`references/official-rules-revised.pdf`, 16 pages; `references/official-rules.pdf` for the older edition).

## Rules

* Revised p6 "bonus actions": "simply call out the name of the card as all players are revealing the cards during a turn.
  After all players have played their chosen cards as normal, the called out action then takes effect." Several calls (and
  menus / takeout boxes played this turn) run by the small number in the lower-right corner of the card, lowest first.
* Revised p13 (Chopsticks / Spoon): call out "chopsticks!" / "spoon!" as all players reveal; for the spoon "announce the name of
  any card you would like" after everyone has played; the holder to the left gives it, and "if you ask for a type of card that
  has variations ... the player may choose between the different variations". p13 (Special Order): a copied utensil "is
  considered to be a copy with the same number".

So at the table everybody knows, from the reveal on, who called a utensil and in which order the actions will run, and the
spoon ask is heard by everyone while the holder is still choosing which variant to hand over.

## Gap (reproduced before the fix)

`getView` exposed `waitingFor` and the chooser's own `choice` only. Other seats could not know that a later seat had called
Spoon/Chopsticks while an earlier bonus was pending, and an observer of a variant-give pause never learned what had been asked
(the `spoon` event is emitted only after the gift). `src/game/public-calls.test.ts` fails 6/6 on the old engine.

## Fix

`GameView.calls: BonusCall[]` (`{kind, playerId, order, ask?}`) is the public projection of the engine's own queue: the action
under way (`GameState.active`, taken off the queue when it starts) followed by the queue, in resolve order.

* Empty while drafting (the queue is only filled when the last pick commits), so no declaration, card, copy target or wasabi
  choice leaks earlier. `noninterference-probe.ts` now also swaps "calls a utensil" for "does not" on every draft pick.
* A spoon call gains `ask` when the user announces it and keeps it through the give pause (and a Special Order copy that
  follows it). The holder's variant options stay in the holder's private `choice`; the gift itself is only the `spoon` event.
* No card ids, menu draws or give options are in `calls`; copied utensils carry the copied card's number because the queue is
  built from `as.order`. Round / turn / rematch reset: the queue and `active` are cleared by `startRound` and by the turn end.
* `getView` stays immutable (the list is rebuilt from clones) and the server already serializes the whole view
  (`room.game = getView(...)`), so reload / reconnect at any pending choice shows the same list. No `src/server` or
  `src/shared` change was needed: the payload only gains a field.

## UI (`src/client/main.ts`, `style.css`)

* Seat bar: every seat with a call shows small badges (icon + printed number) hanging below the seat, so the reveal pop-ups
  (above the avatars) never cover them and adjacent seats with two calls each do not collide at 390px; the call under way is
  coral. The seat's accessible name gets ", calls Spoon 5" / ", asks for Any Nigiri with Spoon 5".
* Waiting dock (existing quiet dock): during a spoon give pause the dock reads "Alex asks for Any Nigiri. Sam is choosing…"
  with the spoon icon (the existing rule that strips the dock around a lone control now only matches a lone button, so the
  icon cannot make the dock lose its backing; the render verifier checks it). The holder keeps the existing dialog.
* The polite live region announces each call once (reveal) and the ask once (when announced). A reload or reconnect settles
  silently (existing reveal mark rule).

## Verification

| Check | Result |
| - | - |
| `pnpm exec tsx --test src/game/public-calls.test.ts` | 9/9 green (utensils, copied numbers, menu/takeout, chopsticks->menu, give pause for nigiri and maki roll, round property); the original 6 were 6/6 red on the old engine |
| `pnpm run test:rules` | all engine suites green |
| `pnpm exec tsx evidence/rules-audit/engine/noninterference-probe.ts` | draft-pick, utensil-declaration, call-list, menu-draw, deck-order checks all hold |
| `scripts/verify-public-calls-browser.mjs` (shipped seat bar / dock on real engine states at 390x844: every seat's badges == engine calls, badges below their seat, no overlaps incl. adjacent seats with chopsticks + takeout, observer dock names the ask (nigiri and, literally, maki roll), holder dock empty, no give options in observer views) | 0 failures (`green-render-390.json`, `give-pause-observer-390.png`, `adjacent-double-calls-390.png`); old client: "Missing renderer: CALL_ICON" |
| `scripts/verify-public-calls-live.js` + `verify-advanced-rules-ui.js` + three socket peers (`verify-advanced-rules-ui-peers.mjs`, ask `type:maki-roll`) | a full 3 round, 4 seat game through the rendered UI: the badges the browser rendered equal the calls the peers received in their views (23 calls, 0 diff); the browser, watching other seats choose, saw 4 announced asks and 4 waiting docks naming the same request, and the displayed request ("Any Maki Roll") equals what the peers actually asked; 0 violations (`live-browser-observer-give.json`, `live-peers-give.json`) |

## Limits

* Crowded seat bars pan horizontally; all eight seats need not be visible at the same time. The focused seat and its badges are reachable.
* Live games use random decks; the live run proves the flow reached (give pauses occurred), the engine tests cover every ordering.
* The verifier's dock sample renders the shipped renderers; the live observer reads the real page.

## Parent integration: reachable seats on narrow screens

The original branch left the eighth seat clipped at 390px. Its right edge was at 442px, and focusing it could not pan the row. The seat bar
now scrolls when needed, reserves room for the hanging call badges and keeps its button positions when those badges appear. Keyboard focus
reveals the whole seat; the row's pan position survives DOM replacement on incoming views, including when focus is outside the row.
The focus ring is inset so the scrollport does not crop it. Inline padding and scroll padding keep focused endpoint badges clear of the
rounded corners; an earlier follow-up snapshot still cropped two endpoint badges despite passing rectangular bounds. Scoring pop-ups remain
in their separate effects layer.

The render verifier no longer exempts clipped seats: it focuses each one and checks the seat and badges against the visible scrollport,
hit-tests painted badge interiors for rounded clipping, and checks badge overlap and the waiting dock after fonts settle. Fixtures use selected dish families and printed utensil numbers (three Chopsticks and three Spoons,
or three Chopsticks plus three Takeout Boxes), rather than inventing extra physical utensils. These are targeted layout fixtures; the
full conserved-card rule scenarios remain in the engine tests.

The old layout failed five reachability assertions at 390px, and the rounded-corner negative control failed two additional checks. The repaired
layout passes at 320, 390, 800 and 1440px. A separate live check,
`scripts/verify-seat-rail-browser.js`, starts an eight-seat game through the real host UI with seven socket peers. It verifies both focus
and pan position across a peer's pick/unpick, without panning the page. It also keeps the user's manual pan when the still-focused seat is
offscreen: routine focus restoration cannot pull the row back, but a genuine focus change still reveals its target. That additional live case
failed before the render-order correction and passes after it. Results are in `seat-rail-checks.json`, with the `rail-*-390.png`
screenshots beside it. The new checks cover layout and update behavior, not animation smoothness.
