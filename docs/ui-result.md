# UI lane result

`src/client/main.ts` is the complete DOM UI. It owns the only `RoomConnection`, `VoiceChat` and `SushiScene` instances and renders from `connection.state.view` (the authoritative `RoomView`). It does not duplicate Socket.IO logic. Only `main.ts` and this file were touched.

## What it does

| Area | Behavior |
| --- | --- |
| Landing | `landingPanel` from `ui.ts`: create table, join by typed code (Enter in the code field joins), `?room=CODE` link prefill, "back to table" for a kept seat (`connection.lastRoomCode()`). Name remembered in `localStorage` (`sushi:name`). |
| Reload / reconnect | `?room=CODE` triggers `connection.resume`. Link health shows a banner. `ended` (replaced / closed / lost) returns to landing with a toast. |
| Lobby | Table code, the seated players by name with their buddy (host crown, "you"), open seats, copy invite link, a game summary line, host-only Start (disabled with the reason). "Tonight's menu" for every seat: the set-menu name (or House special) and tagline, then every dish course by course with a short tag and its scoring rule. Host-only menu planner (src/client/menu-planner.ts): set-menu cards with their dishes and player range (cards that do not fit the seat count are disabled), and build-your-own course tiles with each dish's tag, rule and player limit under the exact `validateMenu` constraints (1 roll, 3 appetizers, 2 specials, 1 dessert, dishes outside the seat count disabled unless chosen, oldest pick drops when over the limit); a footer shows the menu taking shape, the reason it cannot be served, and Serve this menu. |
| Menu book | `paperMenu` for the table's actual menu, from landing, lobby and game. |
| Draft turn | Tray starts covered at every fresh hand (`round:turn`). "Open your tray" calls `scene.setCovered(false)`. Pick by scene click (`onPick`) or by the keyboard list, then Play. Retract with Change (`unpick`). |
| Bonus cards | Chopsticks / spoon toggles from `view.bonuses` (mutually exclusive, matching the engine's one bonus per turn; chopsticks need 2+ cards). Special order picks its copy target from a select and an on-wasabi toggle when it applies. |
| Pending choices | Modal (not dismissible) for every `ChoiceView`: chopsticks second card, spoon ask (any / exact variant), give, menu (4 drawn, menus disabled), copy (+ wasabi), takeout (multi-select, empty allowed). Select then confirm. |
| Scores | Per-round breakdown with item list, auto-opens at `round-end` / `finished`, can be dismissed and reopened. Host: Next round, or Back to lobby after the final game. Winners get a crown. |
| Voice | Consent dialog, then `voice.enable()` (browser prompt). Mic mute toggle, leave voice, status/errors from `VoiceState.message` as toasts. |
| Exit | Confirm dialog (mid-game seat stays reserved), then `connection.leave()`. |
| Reveal narration | `lastReveal.events` become a toast and a polite live-region announcement. |

Accessibility: every control has an accessible name; dialogs use `role=dialog` / `aria-modal`, focus the first control (or `data-autofocus`), trap Tab, close with Escape (choice dialogs are intentionally not closable), and return focus on close. Focus survives re-renders via `data-fid`. A screen-reader-only list describes every plate. The keyboard hand list (`.a11y-hand`) is visually hidden until focused, and permanently visible if WebGL scene creation throws. Reduced motion relies on the existing media query in `style.css`.

## Types and boundaries

No `any` or `as` casts. DOM `dataset` values are only used as lookup keys into the current view (hand, choice options, asks by index); nothing is parsed from them. Exhaustive `never` checks cover `RevealEvent`, `ChoiceView` and dialogs. Handler names are derived from the `handlers` object (`satisfies`).

## Validation

* `tsc --noEmit`: `src/client/main.ts` has no errors against the real engine, connection, voice and shared types. The only error in the real tree is the missing `./scene` module (not yet created by the 3D lane).
* Browser smoke test in a throwaway copy of the repo with a stub `SushiScene` (server and copy removed afterwards): landing renders, create table, second browser context joins by link, host migration plus reload resume, preset select, Start, tray reveal, card select, Play on both seats, turn 2 reached with both plates updated. No app console errors.
* Not exercised in a browser: menu / spoon / takeout / copy / give dialogs, score dialogs, voice, custom menu dialog, mobile layout, the real scene. They compile against the engine types and follow `docs/rules-result.md`.

## Notes for the parent

* `SushiScene` is called as `setHand(cards)` with `{id, type, variant}`, `setPlates(players, selfId)` with played `{id, type, variant}` (face = `as`; flipped takeout cards are passed as `type: 'takeout-box'` since the scene has no card-back API), `setCovered`, `setEnabled`, `resize`, `dispose`. There is no selection highlight API, so selection shows in the dock pill and keyboard list. If the scene exposes one, call it from `onScenePick` / `ui.selected`.
* A small block of extra CSS (icon sizes inside eyebrows and dock text, choice grid cards, bonus toggles, score details) is injected as a `<style>` element at start-up (`extraCss` in `main.ts`). The production CSP allows `style-src 'unsafe-inline'`. Move it into `style.css` if preferred.
* `src/client/voice.ts` still has a debug `console.error('SIG', ...)` line in `handleSignal`.
* Leaving the room with a chopsticks/spoon/menu choice pending still relies on the server's policy for disconnected players (no auto-pick).
