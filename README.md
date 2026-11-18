# Sushi Go! Party — a seat at the table

A private, multiplayer browser adaptation for 2–8 friends. A seated sushi counter, covered serving trays, little food characters, and a menu to open at the table.

## Play

Requires Node.js 22.12+ and pnpm. Install dependencies once:

```sh
pnpm install
```

For local development:

```sh
pnpm dev
```

For friends on different networks, install [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) and run:

```sh
pnpm play:online
```

Keep the terminal open. Open the printed HTTPS link, set a table, and share its invite link with your friends. The host chooses a menu and starts when everyone is seated. All players are human; there is no single-player mode. Use headphones and enable the microphone button to join voice chat.

## At the table

Open your covered tray, choose a dish, and confirm. Everyone reveals together, then the remaining trays pass to the left. Dishes you keep stay on your plate; desserts stay for the whole game. Play three rounds. The menu in the upper corner explains the current dishes. Special utensils and dishes expose their extra choices when available.

Sound effects are synthesized in the browser (no audio files): trays lifting, dishes landing, the belt passing, reveals, special actions, the score tally and the winner fanfare. They start after your first click or key press. Use the speaker button on the home screen, or the ⋯ menu at a table, to turn them off; the choice is remembered.

Move the mouse to look around from your seat: toward a window edge to turn to your neighbours, across the belt or up at the lanterns, and the middle of the window to face your tray. The view stays put while the pointer is over the dock or a panel. Touch screens and reduced-motion settings keep the fixed view.

Keyboard users can tab through the available dishes and controls. Escape closes the menu. The app respects reduced-motion preferences.

## Development checks

```sh
pnpm test:rules
pnpm test:rooms
pnpm test:client
pnpm build
```

The rules checks cover scoring, simultaneous reveals, special actions, deck composition and complete games. Transport checks use actual Socket.IO clients to exercise rooms, privacy and reconnects. Browser and online-hosting validation performed during development is recorded in `docs/VALIDATION.md`.

## Credits

Sushi Go Party! is designed by Phil Walker-Harding, illustrated by Nan Rangsima, and published by Gamewright. This is an unofficial fan project for private play. See [the official rules](https://gamewright.com/pdfs/Rules/SushiGoPartyTM-RULES.pdf) and [reference provenance](docs/REFERENCES.md). Original reference media is kept under `references/`; those files are not bundled into the playable app.
