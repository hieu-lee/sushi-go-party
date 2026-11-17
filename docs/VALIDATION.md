# Validation record

## Foundation

Rules: `pnpm test:rules` passed 122 tests. The rules engine covers all 23 families, printed special-action order, eight presets/custom menus, 2–8 players and all three rounds. Worked scoring examples, hidden-hand views, conservation and randomized complete games are covered. The rules audit found and fixed delayed Miso discard during bonus choices; its three regressions fail before the repair, including a complete legal round conserving all 69 selected cards. Public bonus declarations and Spoon requests now appear at their rulebook timing, while draft picks and give options stay private (nine additional tests). Source downloads and audit probes are recorded in [the engine audit](polish/rules-audit-engine.md) and [public bonus verification](polish/public-bonus-announcements.md). The exact physical variant distribution of fruit and some deck splits is documented in `rules-result.md`; rule fidelity is not a claim that every physical card has been independently inventoried.

Rooms/voice: `pnpm test:rooms` passed 31 real-socket tests. Three isolated browser identities exchanged generated audio over all six directed WebRTC links, including mute, leave, socket reclaim and voice rejoin (`evidence/voice-browser.json`). This proves signaling and RTP delivery with synthetic audio; it does not prove physical microphones/speakers or TURN across restrictive networks. Rooms are in memory and end on a server restart.

## Integrated client

`pnpm build` passes strict TypeScript and the production Vite build. After all 23 food families integrated, the uncompressed JavaScript chunk is about 1,052 kB (324 kB gzip), with Vite's size warning. No frame-rate or GPU-time performance guarantee is claimed.

Two independent task-browser seats completed real UI matches through all three rounds: My First Meal and Dinner for Two. Both seats agreed on final scores. The advanced match exercised drawn Menu choices and first-pick Special Order selection. The retained DOM driver is `scripts/verify-game-ui-browser.js`; exact results are in `evidence/browser-match-basic.json` and `evidence/browser-match-advanced.json`.

Actual canvas dome and dish clicks were checked at 1440px desktop and emulated 390×844 touch. Both selected the matching dish and enabled Play. One seat's committed dish stayed hidden until both committed; both then saw the same reveal. Public plate/dessert inspection decoded its model thumbnails, and portrait had no horizontal overflow. Evidence: `browser-physical-picks.json`, `art-desktop.png` and `art-mobile.png`. The held-menu screenshot went with the first-person menu hands, which were removed; the plain paper menu is `scene-animation/after-menu-paper-open.jpg`.

Scene lifecycle regression script: import `scripts/verify-scene-browser.js` in a private `/healthz` dev page. It checks landing nigiri on wasabi, opening a tray after reduced-motion idle, bounded seat resources over repeated matches, and leaving mid-transfer before reusing card IDs in two- and six-seat games. The earlier reviewed scene reproduced all four failures before the repairs. This script uses public scene setters and inspects the resulting Three.js objects/resource counters; it adds no production test hook.

The network lane exercised the Cloudflare launcher and HTTPS health/socket connection against a stub build. A final real-production-app tunnel smoke check remains for the full polish integration. No local tunnel is promised to stay running after development.

## Continuing polish

All 23 dish-family feature commits and the detailed ceramic restaurant are integrated. The parent verified all 69 final dish-review verdicts and refreshed all 43 menu icons from the final models, preserving their alpha channels. Both detail levels render with unclipped tiles; all served icons decode. See [asset integration](polish/asset-integration.md) for exact checks and receipts.

The separate scene task is checking physical placement and animations against these final models, including the user's correction to remove the hands grabbing the menu. Combined real-game animation and final production-tunnel checks remain pending that integration.
