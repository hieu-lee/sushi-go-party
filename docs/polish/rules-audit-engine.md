# Engine rules audit (lane `rules-completeness`)

Base `dae673c`. Scope: `src/game/**`. Authority: `references/official-rules-revised.pdf` (16-page publisher edition; page numbers below are
its printed pages, verified by rendering the PDF) with `references/official-rules.pdf` (older Gamewright edition) as cross-check. The audited
rules agree; the revised edition adds "one bonus action card per turn" (p6) and the
"flipped cards are one separate color" lines (p12, p15). The old soy sauce text "only dessert cards played in the current round are counted"
matches the engine (desserts aside from earlier rounds are not in the play area). Gamewright's product page and FAQ
(https://gamewright.com/product/Sushi-Go-Party, https://gamewright.com/faq/) yielded no additional clarification during the agent's search.
The open questions below remain unresolved in the sources consulted.

The parent searched the publisher's product page and rules index, followed its Rules of Play link, and freshly downloaded both PDFs on
2026-11-17. SHA-256 checks confirmed they match the PDFs in all three audit worktrees byte-for-byte. The downloads, URLs, sizes and hashes are
recorded in `references/rules-source-verification.json`. The 16-page document is the revised Gamewright-authored manual hosted on Amazon;
the publisher's own site currently links the older nine-PDF-page spread edition. These are base-game rules, not Chef's Special.

**Result: independent parent review found and corrected an immediate-Miso-discard bug missed by the original no-defect audit.** The original
110 tests supply the baseline coverage below; three focused regressions now cover discard timing during pending bonus actions. The audit
cross-checked the cited rule expectations against the book rather than treating the tests as authority. Extra evidence is in `evidence/rules-audit/engine/`
(rerunnable probes, not part of `pnpm test:rules`). The parent strengthened the probes to require completed games, choose legal table sizes
instead of silently skipping games, check privacy scenarios actually execute, and preserve private data for its rightful viewer. A timing
fixture was also corrected to include all its cards in the selected menu.

## Confirmed correction: immediate Miso discard

Page 11 requires clashing soups to be discarded immediately. The engine instead waited until every bonus action ended. This left discarded
soups available to a bonus Special Order. In a complete legal ten-turn round with all 69 selected cards conserved, that illegal copy let the
player keep two Tofu (six points) instead of copying a legitimate Tofu target and making the set worth zero: 22 points rather than 16.

`checkMiso` now runs after the initial simultaneous reveal and after each answered bonus choice, before another choice is exposed. It counts
all soups played in the current reveal, including those already discarded, so a later third soup is also discarded immediately. Earlier-turn
soups remain. No network or action schema changes are needed. The three regressions in `rounds.test.ts` failed on the original engine and pass
after this repair; one plays the full conserved-card round through `act`, while the others inspect board state with further bonuses pending.

## Final Special Order correction

Re-reading both nigiri sentences on revised p14 resolves the earlier ambiguity: only a copy of a bare nigiri may take an empty wasabi. A copy of a paired squid stays worth 3, even with a spare wasabi; the pair plus its copy scores 12, not 18. The strengthened existing `nigiri copy` test covers bare/paired targets with default, true and false `useWasabi` in a legal Special Order/Wasabi menu. It fails on the old engine because the paired copy takes the spare wasabi. The shared `copyCard` path and draft toggle now honor this restriction.

## Rule-to-verification table

`T:` = existing test in `src/game/` (`setup/scoring/turns/rounds/fuzz.test.ts`). `P:` = probe in `evidence/rules-audit/engine/`.

### Setup, menus, dealing

| Rule | Source | Engine | Verification |
| --- | --- | --- | --- |
| 181 cards: 12 nigiri, 12 per roll, 8 per appetizer, 3 per special, 15 per dessert | p2 Contents | `catalog.ts DISHES` | T setup "all 23 dish families summing to the 181 cards" |
| 8 preset menus, exact cards | p3-4 | `PRESET_MENUS` | T setup "eight official menus with their exact cards" |
| Custom menu: nigiri + 1 roll + 3 appetizers + 2 specials + 1 dessert | p4 | `validateMenu` | T setup "enforces menu composition" |
| Menu / Special Order: 2-6 only; Spoon / Edamame: 3-8 only; 2-8 players | p4, p12-14 card text | `DishInfo.min/maxPlayers` | T setup "per-dish player limits", "declared preset ranges match validator" (every table size), fuzz (3 extra menus at every size) |
| Hand 10/9/8/7 for 2-3/4-5/6-7/8 | p5 table | `handSizeFor` | T setup per player count |
| Desserts shuffled in 5/3/2 (2-5p) or 7/5/3 (6-8p); 5 desserts unused in 2-5p | p5 | `dessertsForRound`, `dessertPile` | T setup dealing; T rounds "reshuffles unplayed desserts" |
| 3 rounds; all non-dessert cards reshuffled, played desserts kept aside | p7 | `nextRound`, `endRound` | T rounds transitions + fuzz conservation every 5th action, P invariant-fuzz (15 265 actions across 120 completed three-round games, presets + 40 generated custom menus, legal player counts) |
| Simultaneous face-down pick, reveal together, hands pass LEFT | p5 | `submitPick/resolveTurn/finishTurn` | T turns "reveals every pick together, then passes remaining hands to the left"; direction = seat+1, same as spoon "left" |

### Hidden information

| Rule | Source | Engine | Verification |
| --- | --- | --- | --- |
| Hands, committed picks (incl. blind Special Order target, declared utensil), menu draws, deck order, pending give options are private | p5-6, p12-13 | `getView`/`choiceView` | T fuzz "no hidden-card leaks" (JSON id scan); **P noninterference-probe**: a viewer's whole `GameView` is byte-identical when only another player's pick content (2 178 checks), another player's private menu draw (44) or the deck order (3 364) differs |
| Public: ready flags, revealed plays, bonus calls (chopsticks/spoon ask/holder), menu choice, takeout flips, special order target, who must decide | p6 ("call out the name"), p13 | `Reveal`, `waitingFor`, `ready` | T turns spoon/menu/takeout `lastReveal.events` assertions |
| Rejected action leaves state untouched; all APIs immutable | n/a (engineering) | `act` clones | T setup "rejects malformed payloads... without changing state", "does not mutate input state" |

### Bonus actions, priority, utensils

| Rule | Source | Engine | Verification |
| --- | --- | --- | --- |
| Chopsticks/spoon usable only on a turn after the one they were played; nothing happens when played | p6, p12, p13 | `usableBonus` (`c.turn < turn`) | T chopsticks "cannot be used the turn it is played", T spoon "can only be called with a spoon played on an earlier turn"; **P timing T2**: spoon obtained by a spoon is not usable that turn, usable next turn |
| One bonus action card per player per turn (revised) | p6 | `submitPick` | T "rejects two utensils together while allowing either independently" |
| Bonus action after all reveals, before hands pass; priority by lower-right number (chopsticks 1-3, spoon 4-6, menu 7-9, takeout 10-12; numbers read from p6/p12/p13 art) | p6 | `queue` sorted by `order`, then seat | T rounds "resolve by printed number, not seat", "takeout box found through a menu is ordered by its own number" |
| Chopsticks: second card from current hand after all reveals, played immediately; chopsticks returns to hand before passing; unused = 0 | p12 | `answerPending` chopsticks | T chopsticks (second card chosen after reveal, goes back to hand and is passed on, needs second card, face-down chopsticks inert); **P timing T1** (second card Special Order may copy this turn's first card) |
| Spoon: announce any card after reveals; first player to LEFT with it in current hand gives it; play it immediately; spoon goes to giver's hand; nobody holds it -> discard; unused = 0 | p13 | `resolveSpoon` | T spoon: search order, own hand ignored, same-turn plays ignored, no-holder discard, exchange/rotation exactly |
| Spoon general ask: holder chooses variant; exact ask: only the exact card | p13 Note | `matchesAsk`, `give` choice | T spoon "general type lets first player choose", "exact variant ask" |
| Extra-card rules: nigiri must go on an empty wasabi; miso counts this turn; uramaki scores at 10; menu/takeout played this turn and ordered by number; chopsticks/spoon kept; special order chooses immediately | p13 | `playCard` | T turns (wasabi via spoon), T rounds miso via chopsticks/menu/SO, T SO via chopsticks, chained menu->takeout ordering |
| Menu: draw 4, play 1 non-menu, return 3 and shuffle, discard menu | p12 | `execute` menu | T menu (4 private, non-menu only, reshuffle, discard, all-menu draw, short deck) |

### Scoring families (23)

| Family | Source | Engine | Verification |
| --- | --- | --- | --- |
| Nigiri 1/2/3, wasabi x3 on the next nigiri, 1 nigiri per wasabi, empty wasabi 0 | p8, p15 | `place`, `scoreRound` | T scoring nigiri; T turns wasabi |
| Maki 6/3 (2-5p), 6/4/2 (6-8p), ties full points, 2nd still awarded after a tie for 1st (book example 5,5,3,1 -> 6,6,3,0), >=1 maki | p8 | `rankPoints` | T scoring official example + 6-8p ties |
| Temaki most +4, fewest (incl. 0) -4, ties full, no penalty with 2 | p8 | `scoreRound` | T scoring temaki (4 tests) |
| Uramaki race 8/5/2, simultaneous finishers by icons, remaining tie shares place and next is skipped, discard on score, several places per player, leader at round end takes next unclaimed place | p9 | `checkUramaki`, `scoreRound` | T rounds uramaki (7 tests incl. book example, SO copy discarded, 9 vs 10 icons); P invariant-fuzz: no player holds >=10 icons with places left after any action |
| Tempura 5/pair, sashimi 10/triple, dumpling 1/3/6/10/15, eel -3 / 7, tofu 2/6/0 | p11, p10 | `scoreRound` | T scoring |
| Onigiri unique-shape sets 1/4/9/16, several sets, book example 9+1 | p10 | `onigiriPoints` | T scoring; **P onigiri-bruteforce**: layer scoring equals optimal partition for all 625 shape-count combos (0-4 each) |
| Edamame: per opponent with edamame, max 4 per card, 0 if alone | p10 | `scoreRound` | T scoring (book example 6/4/2) |
| Miso: 3 each; 2+ played in one turn (any path, any player, SO copy included) immediately discarded | p11, p13, p14 | `checkMiso` after reveal and each answer | T rounds miso (7 tests), including the complete legal Special Order exploit, a later third soup and an earlier-turn original; P invariant-fuzz checks every returned state, including actions and completed rounds/games |
| Soy sauce: 4 per soy for most (tied) different colors; soy itself counts; SO = copied color; flipped = own color | p12 | `distinctColors` | T scoring soy, flipped color |
| Tea: 1 per card in biggest same-color set, flipped = own color, SO = copied color | p15 | `biggestColorSet` | T scoring tea (book example 4). Nigiri and Wasabi sharing yellow is explicit. Rough tile-body sampling on p3-4 supports the other families being distinct, but does not prove every physical card's color grouping. |
| Chopsticks/spoon/menu/takeout/SO (copying) | p12-15 | see above and below | see above and below |
| Takeout box: flip any earlier-turn cards, each worth 2, discard box, flipped cards lose their dish/color/wasabi role | p15 | `execute` takeout, `flipCards` | T takeout (3 tests), scoring "every flipped card is worth exactly 2" |
| Special order: blind pointing at pick, discarded with no target, copies icons/variant, only a copy of a bare nigiri may take an empty wasabi, wasabi copy is a new empty wasabi, SO of SO, chopsticks/spoon copy keeps number and returns to hand as SO, flipped copy flips, original flipped later keeps copying, dessert copy kept for game end | p14 | `copyCard` | T special order (11 tests) |
| Pudding most +6 / fewest -6 (no penalty 2p), GTIC sets of 4 = 12, Fruit per type -2/0/1/3/6/10 | p16 | `scoreDesserts` | T scoring (book examples 4,2,1,1 and 0/1/4 fruit); T rounds game end |
| Winner: most points, tie -> most dessert cards, else shared | p7 | `endRound` | T rounds winner tests |

## Open ambiguities (no primary clarification; engine choice stated)

1. **Everyone tied at 0** (e.g. nobody plays Temaki or Pudding). Literal reading: everyone is "most" and "fewest", so 3+ players net 0 and 2 players each get the full +4/+6. Kept literal. Only matters in 2-player all-equal rounds/games and is symmetric.
2. **Uramaki 10 icons reached by a bonus action in the same turn as a reveal finisher.** Engine scores sequentially (reveal finishers, then bonus actions in printed-number order), following p13 "immediately score them". Reading the p9 sentence "same turn" as including bonus actions would tie them instead. P timing T3 documents current behaviour (8 then 5).
3. **Special Order copying a Menu/Takeout Box played this turn that has not resolved yet.** Engine forbids it (once resolved they are discarded, so the book's clarification list has no entry for them).
4. **Flipped nigiri frees its wasabi; flipped wasabi leaves its nigiri at base value; a flipped played dessert scores 2 and returns to the main deck** (book: flipped cards are "no longer considered to be the card depicted").
5. **Unplayed desserts return to the main deck for later rounds** (p7 "all cards, except played dessert cards, are collected and re-shuffled"); the dessert pile only supplies each round's new set.
6. **Equal printed numbers** (a Special Order copying a spoon keeps that spoon's number; if that spoon later reaches another player both carry the same number): tie broken by seat.
7. **Spoon asks for a dish not on the menu** are rejected instead of being a wasted spoon (harmless, nothing hidden is revealed either way).
8. **Physical deck splits** (nigiri 4/5/3, maki and uramaki 4 each, onigiri 2 per shape, fruit 2/2/2/3/3/3) are not in the book (only family totals on p2). These are the engine's reconstructed distributions, not independently verified physical-box contents. They affect variant probabilities.

## Cross-lane notes

None required: the view/action contract in `docs/rules-result.md` matches the code (`getView` fields, `act` payloads, `waitingFor`/`ready` semantics verified by the non-interference and fuzz probes). Server policy for a disconnected player waiting on a `choice` remains the server lane's job (engine never auto-answers, by design).

## Rerun

```
pnpm exec tsx evidence/rules-audit/engine/invariant-fuzz.ts 120
pnpm exec tsx evidence/rules-audit/engine/noninterference-probe.ts
pnpm exec tsx evidence/rules-audit/engine/onigiri-bruteforce.ts
pnpm exec tsx evidence/rules-audit/engine/timing-probe.ts
pnpm test:rules
```

Suppressing every action in round 3 falsely passed the original fuzz probe; the strengthened probe rejects it as stalled. Its Miso check
also now includes pending actions and completed-round/game states, which the original probe skipped. The source downloads are identical to
the rulebooks used by the original agent; a source change did not cause the Miso discovery.

After the production repair, the parent ran all 113 rules tests, project typecheck, all four audit probes above and a strict standalone
TypeScript check of the four probe files (the project tsconfig excludes evidence). All passed. No server, browser or build changes are in
this repair, so those checks belong to the separate network/UI and final integration passes.
