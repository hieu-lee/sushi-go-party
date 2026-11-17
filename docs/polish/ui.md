# Immersive match UI

Scope: `src/client/main.ts`, `src/client/ui.ts`, `src/client/style.css` (non-scoring UI), `scripts/verify-game-ui-browser.js`, `scripts/verify-layout-browser.mjs`, `evidence/ui/**`. The score dialog, score rows, reveal toast and score CSS were not changed. Those belong to the scoring worker.

## What changed

The 3D table is the screen during a match. Only game state and the current action float over it.

| Area | Before | After |
| --- | --- | --- |
| Top left | Brand mark and "PARTY AT THE TABLE" wordmark | Round dots and "Turn N". Screen readers also hear "Round R of 3". The deck count is gone. |
| Top centre | Pill with round, turn and deck count | Nothing |
| Top right | MENU pill, mic, leave voice, leave | Menu book, mic and table options (⋯), all icon only, with hover/focus labels. The popover holds Leave voice (when on) and Leave table. Escape or a click outside closes it, and focus goes back to ⋯. |
| Draft dock | Dish name, scoring blurb, Play and a floating copy of the dish name | A single button: "Pick a dish" (disabled) or "✓ Play *Dish*". Scoring rules show on hover through `title`. Bonus utensils are icon + number toggles (`aria-pressed`). Special Order shows its target select and a wasabi toggle. |
| Picked | Name, waiting list, Change | `✓ Dish · Waiting for X & Y` (or "N players") · Change |
| Tray dome | Opened by hand every turn | Opened by hand once per round (fresh deal). Passed hands open on their own. A tap on the dome or "Open tray" still works. |
| Other player's special | "X's choice / Special dishes at work…" | "X is choosing…" pill |
| Round end | Label, Scores, Next round | Scores and Next round (host), or "Waiting for host" |
| Special choices | Pick, then confirm, under an eyebrow + title + rules text | Tap the dish to commit (chopsticks, spoon ask, menu, copy, give). Takeout keeps multi-select + "Box N / Keep all". Focus starts on the title, so a stray key press cannot commit. Copy shows a "Nigiri on my wasabi" toggle above the grid. |
| Plate inspection | Eyebrow, title, "Back to the table" button | "Name *score*" heading, ✕ button, shade click, Escape |
| Leave / voice dialogs | Eyebrows, longer copy | Short copy. The shade click cancels. Microphone consent stays explicit. |
| Landing / lobby | Marketing copy, footer slogans and seal, panel labels, link text, seat count, duplicated voice errors | Headline, name field, Set a table, or join. Lobby: Table code, seats (with names, host and offline in labels), Invite link, Menu picker, Start. |

Dead code and CSS were removed: footer, hero subtitle, the separate `selected-name` pill, dock copy blocks, unused helpers (`sameAsk`, `askSel`, `submitChoice`) and unused rules (`sound-hint`, `tray-progress`, `disclaimer`, `hand-sr`, `dish-pick`, `link-text`, `panel-foot`, `field-label` and others).

## Layout comparison

Two arrangements were compared in a real two-seat game (`evidence/ui/proto-*`):

* **A, chosen:** seats in a bottom bar, with the action just above them.
* **B:** seats in a top rail, with the action alone at the bottom.

B looks emptier at the bottom. But the rail sits over the opponents' 3D seats, name placards and plates, and with 8 players it would cover most of them. A keeps the seats on the empty foreground counter and in thumb reach on phones. The opponents stay visible.

## Fixes found while verifying

* The dock was centred with `left:50%` plus a translate, so it shrank to half the viewport (193 px at 390 px wide). It is now centred with `left/right` + `margin:auto` + `fit-content`. The old scroll box is gone because it clipped the tooltips. The worst case (8 utensils + Special Order select + wasabi + Play) fits at 390 px (`evidence/ui/layout-390.json`).
* The table-options popover closes on a capture-phase `click`, not `pointerdown`. A re-render on pointerdown would swallow the click on the control you meant.
* Choice dialogs focus their title (`tabindex=-1`). Review found that Shift+Tab from the title escaped the modal. The Tab trap is now `trapTab`, which also wraps from a focused element outside the tab order. The layout script runs `trapTab` on the rendered copy dialog. With the old condition it fails.

## Validation

* `pnpm build`: strict `tsc` plus the Vite production build pass. The only warning is the existing ~750 kB chunk warning.
* Real browser games, using a dev server and isolated task-browser contexts. Every action went through the rendered controls via `scripts/verify-game-ui-browser.js`. All seats agreed on final scores in every game (`evidence/ui/browser-matches.json`):
  * Default menu with 2 seats.
  * Custom menu with chopsticks + special order, 2 seats, played twice.
  * Spoon + takeout with 3 seats: spoon ask and give.
  * Menu + takeout with 3 seats: menu order and takeout box.
  * One more default-menu game between the 390 px seat and a desktop seat.
* Real canvas clicks:
  * 390×844 touch: a tap on the dome opened the tray, and a tap on a dish selected it and enabled "Play Miso Soup".
  * 1280 desktop: the same two clicks worked.
  * Before the reveal, the other seat's plate inspection showed "No dishes yet" and the seat label showed "ready". After the reveal it showed the dish. Turn 2 opened without a click.
* Reconnect and navigation:
  * Leave from the popover goes to the confirm dialog and then the landing. "Back to table" restored the same mid-game seat at turn 2.
  * When a slow startup resume timed out, "Join table CODE" reclaimed the same seat with the stored token.
  * The lobby host migrated during a reload.
  * "Back to lobby" rematches worked.
* `scripts/verify-layout-browser.mjs` at 390 px checks the real renderers:
  * The dock and its children stay in the viewport, with no page scroll.
  * The top bar and the open popover fit.
  * The hidden keyboard hand ignores pointers until it gets focus.
  * The copy dialog with 8 targets and the wasabi toggle fits, and its title takes focus first.
  * Shift+Tab from the title wraps to the last control, and Tab from the last control wraps to the first.
* Tooltips: hovering the mic shows "Join voice chat". The voice consent dialog opens and cancels. Allow reached the browser prompt, and this headless browser blocks the microphone, which shows as a toast.

The rules and rooms suites were not rerun. Their contracts (engine, server, connection, voice) were not touched.

## Limitations

* A copy choice (Special Order reached through chopsticks or a menu draw) did not come up in the random real games. Its dialog is only checked by the 390 px renderer test.
* Under heavy machine load, page loads took about 40 s. The startup `connection.resume` then timed out ("You are offline.") before the socket connected. The landing still reclaims the seat with one click. Waiting for the socket belongs in `connection.ts`, which is outside this scope.
* Voice "on" states (mute and Leave voice in the popover) were checked through the renderer test only. The headless browser has no microphone.
