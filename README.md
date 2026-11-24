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

Keep the terminal open. Open the printed HTTPS link, set a table, and share its invite link with your friends. Everyone in the lobby sees tonight's menu, with what each dish does. The host taps Change menu to pick a set menu or build one course by course (each dish shows its effect and any player-count limit), then starts when everyone is seated. All players are human; there is no single-player mode. Use headphones and enable the microphone button to join voice chat.

## At the table

Open your covered tray, choose a dish, and confirm. Everyone reveals together, then the remaining trays pass to the left. Dishes you keep stay on your plate; desserts stay for the whole game. Play three rounds; the host can stop early with End game in the ⋯ menu, which takes everyone back to the lobby. The menu in the upper corner explains the current dishes. Special utensils and dishes expose their extra choices when available.

Sound effects are synthesized in the browser (no audio files): trays lifting, dishes landing, the belt passing, reveals, special actions, the score tally and the winner fanfare. They start after your first click or key press. Use the speaker button on the home screen, or the ⋯ menu at a table, to turn them off; the choice is remembered. A cosy lofi track loops quietly in the background from your first click (except on the sound, music or ⋯ buttons); the music-note button (home screen) or the ⋯ menu turns it off, and that choice is remembered too.

Look around from your seat like a first-person game. On a computer, click the table to lock the mouse: moving it turns your view, and the dot in the middle aims. Click the dome to open your tray, click a dish to lift it, and click it again (or press Space) to play it. Space also opens the tray and starts the next round, number keys toggle the extras shown on the dock, S toggles your spoon, C changes a dish you already placed, and M opens the menu while you look around (and M closes it again at any time). Dialogs give the cursor back and closing one locks it again; tap Shift for the cursor at any time and again to look around, where the browser allows it without a click, and not while a dropdown, or a button reached with the keyboard, has focus (in full screen, Shift keeps full screen; Esc also gives the cursor back but leaves full screen). For the most immersive table, press F (or the full-screen button in the top bar) to fill the screen. On a phone or tablet, swipe the table to look around and tap as usual.

Photo mode: the camera button on the home screen takes the forms away and lets you walk around the restaurant. Move with `W` `A` `S` `D` or the arrow keys (hold Shift to run) and look around with the mouse like a first-person game (the mouse is locked to the page: tap Shift on its own for the cursor and tap it again to look; Esc gives the cursor back too, and then a click takes the mouse again; a click while looking takes a photo); on a phone or tablet, walk with the pad on the left and drag anywhere else to look. The shutter button (or Space) saves what you see as a PNG; Esc or Exit takes you back to the home screen. Furniture and the counter stop you, and a table you join ends the walk.

Before you sit down, pick a seat buddy under your name: one of eight little food characters (salmon nigiri unless you choose another). At the table every friend appears as their buddy on their stool, with their name over its head. Buddies breathe and fidget while they wait, turn to wherever their player is looking, so you can see when someone looks at you, and show a speaker while their player talks on voice. Your pick is remembered for the next table; a seat you come back to keeps the buddy it had.

Keyboard users can tab through the available dishes and controls. Press `H` for Chopsticks or `S` for Spoon when the matching button is available, with or without the mouse locked. Escape closes the menu. The app respects reduced-motion preferences.

## Development checks

```sh
pnpm test:rules
pnpm test:rooms
pnpm test:client
pnpm build
```

The rules checks cover scoring, simultaneous reveals, special actions, deck composition and complete games. Transport checks use actual Socket.IO clients to exercise rooms, privacy and reconnects.

## Credits

Background music: "Hot Spring Town" by Kistol, made for [Town Music Jam 3](https://itch.io/jam/town-music-jam-3). Sushi Go Party! is designed by Phil Walker-Harding, illustrated by Nan Rangsima, and published by Gamewright. This is an unofficial fan project for private play. See [the official rules](https://gamewright.com/pdfs/Rules/SushiGoPartyTM-RULES.pdf) Rules text is kept under `references/`; those files are not bundled into the playable app.
