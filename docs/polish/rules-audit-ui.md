# Rules audit: lobby menu, custom menu, and advanced choice controls

Base `3ecdf45` (immediate Miso discard merged; first audited on `dae673c`), lane `hieu-lee/rules-choice-ui`. Authority is the publisher rulebook only
(`references/official-rules-revised.pdf`, 16 pages, plus the older `official-rules.pdf`; page numbers below are the
revised edition's). Engine, server and docs were read as contracts and not changed.

## Digital setup

The physical table agrees on the menu together (p2 setup steps 4-5, p4 "Create your own menu"). The digital table keeps
that: the host applies the table's menu (`room:menu`), everyone sees it, nobody votes. Legal menu = nigiri + 1 roll + 3
appetizers + 2 specials + 1 dessert (p4); Menu and Special Order not with 7-8 players, Spoon and Edamame not with 2 (p4).
The server validates at `max(2, seats)` when the host sets it and again at start; join/leave never revalidate.

## Confirmed gaps and fixes (all in `src/client/main.ts`, `style.css`)

| # | Rule / contract | Old behavior (reproduced) | Fix |
| - | - | - | - |
| 1 | p4: Spoon/Edamame need 3+ players | A lone host saw Master Menu, Points Platter, Cutthroat Combo, Big Banquet enabled in the preset list; choosing one returned the server error "Spoon cannot be used in a 2 player game". The UI treated 0-1 seats as "everything fits" while the server validates at 2. | Preset `fits` uses the same clamped seat count as the custom dialog and the server. |
| 2 | p2/p4: the table decides the menu together | Non-hosts saw only the menu name and had to open the menu book; nobody saw the dishes in the lobby. | Dish strip (all dishes of the current menu) in the lobby for every seat. |
| 3 | p4 legal menu / error feedback | When a seat left and the menu became illegal (Spoon with 2 players) only the host saw why Start was disabled; the others saw only "Waiting for the host". | The reason shows for every seat. |
| 4 | p4 category counts | In the custom dialog "Use this menu" and the reason sat inside the nested 50dvh scroll area: at 390x844 Apply was at y=878..924 (off screen). | Scroll area holds only the dish groups; reason and Apply/Cancel stay visible. Counts read `pick N · x/N` for every category. |
| 5 | p4 legal menu | After a seat left, a selected-but-now-illegal dish (Spoon) was disabled and could not be deselected; the host had to click two other specials to push it out. | A selected illegal dish stays clickable so it can be removed; unselected illegal dishes stay disabled. |
| 6 | host-only menu | The custom dialog stayed open for a seat that lost the host role (migration) and could not apply. | The dialog only exists for the host in the lobby. |
| 7 | p15 takeout box / p14 special order ("remember which nigiri it is copying") | Takeout and Copy dialogs showed a Squid/Salmon Nigiri sitting on wasabi and a bare one with the same text, although flipping the first loses the x3. | Dishes on wasabi read "... on wasabi" in the dialogs, the special-order target select and the accessible names. |
| 8 | p13 spoon ask (any / exact variant) | Ask buttons inherited the 90px dish-tile height: 18 asks (nigiri, maki, onigiri...) needed ~10 screens of scrolling at 390x844. | Compact ask tiles. |
| 9 | Dead control | The copy dialog offered "Nigiri on my wasabi" when `choice.emptyWasabi`. That choice only comes from chopsticks/spoon/menu playing a Special Order, and a legal menu has 2 specials, so Wasabi can never be on it with them (p4). The control was unreachable. | Removed; the draft-time toggle (Special Order from hand, p14) stays. |

Layout guards that the new lobby content needs (not rule gaps): the lobby panel scrolls when taller than the viewport
(`max-height: 71dvh - 20px`, no sideways scroll, tooltip right-aligned), and below 700px viewport height it compacts
(smaller code, 30px avatars, no vacant seats) so Start stays visible with 8 seats at 1440x580. The custom dialog keeps a
9rem minimum dish list so it never collapses on short landscape phones (568x256).

Cross-lane contract note (no engine change required): during the actions phase other seats only know `waitingFor`.
In the physical game utensils are called out at the reveal (p6), so the queued public order of bonus actions
(who, which card, printed number) is public. `GameView` has no public queue field; the UI narrates each action when it
resolves from `lastReveal.events`. Adding a public `pending` list would let the UI say "Alex is using Spoon" earlier.
Not blocking.

## Verified without changes

* Simultaneous picks (p5): the view exposes only `ready`; the tray stays changeable until the last seat commits
  (`unpick`), selection survives the change, the hand is hidden while committed.
* One-step choices (chopsticks, menu, give, copy, spoon ask) commit on one tap but initial focus is the title, so
  Enter/Space opening the dialog cannot commit; a double click sends one action (busy gate); reload with a pending
  choice restores the same dialog and options; only the chooser's view carries `choice`, so no other seat gets a dialog.
* Menu draw (p12): menus are disabled in the 4 drawn cards, enabled controls == `choosable`.
* Spoon (p13): general and exact asks both render; give dialog appears only to the holder of several variants.
* Takeout (p15): multi-select, "Keep all" with nothing selected, "Box N" otherwise.

## Verifiers

| Script | What it proves | Red on old | Green |
| - | - | - | - |
| `scripts/verify-advanced-rules-ui.js` `verifyLobbyMenuRules` | rows 1-6: preset availability by seat count, custom dialog, join/leave with real socket seats, 7 seats | 8 failed checks | 17/17 |
| `scripts/verify-choice-render-browser.mjs` | rows 7-9: shipped renderers on real engine states of every choice kind, compared to the engine's options, at 390 | 2 failures | 0 |
| `scripts/verify-advanced-rules-ui.js` default export + `verifyChangePickBeforeReveal` + `scripts/verify-advanced-rules-ui-peers.mjs` | full games through the rendered controls with socket peers: spoon (general/exact, give), chopsticks, menu, takeout, change pick before reveal | n/a (no gap) | 0 violations |
| `scripts/verify-layout-browser.mjs` | existing dock/dialog layout at 390 | n/a | ok |

Results: `evidence/rules-audit/ui/red-old-ui.json`, `green-fixed-ui.json`, screenshots next to them.

## Limits

* Special Order copy via a utensil with a nigiri target and an empty wasabi cannot happen in any legal menu, so no dialog
  or e2e covers it; the draft-time toggle is covered by `verify-layout-browser.mjs` rendering only.
* Copy dialog (Menu + Special Order) is covered by the engine-state render verifier; the live e2e games drew it zero times.
* Games use random decks; e2e proves the flows reached, `kinds` in each result says which.
* Rulebook ambiguity not resolved by the UI: whether a Special Order copying a nigiri that already sits on a wasabi may
  take another empty wasabi (p14 only says it is not also on the same wasabi). The engine allows it; the UI does not
  have a dialog toggle for it (see row 9).
* Voice, scene animation and score animation untouched.
