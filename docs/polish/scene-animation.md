# Scene choreography, contact and kept desserts

Branch `hieu-lee/scene-choreography`, started on `6dfe001` and moved onto `dae673c` (the 23 polished food recipes at
`488d585` plus the refreshed menu icons); everything below was rechecked on the final recipes. Files: `src/client/scene.ts`, new `src/client/scene-motion.ts`,
`src/client/food.ts` (new `foodBounds`, API unchanged), `src/client/restaurant.ts` (removed the now unused
`lowestPoint`), `src/client/main.ts` (forward public desserts to the scene; the menu only tells the scene whether it is
open), `src/client/ui.ts` (the menu's close button type), `src/client/style.css` (unchanged after the menu hands went),
`scripts/verify-scene-browser.js`, new `scripts/scene-peers.ts`, `evidence/restaurant/seat-clearance.js`
(renamed stick field, kept desserts in the check), `evidence/scene-animation/**`, and the recipe passes' copies of the
scene verifier (`evidence/polish/*/verify-scene-*.js`, `evidence/polish/edamame/lifecycle.html`): they read three
internals of the old scene. Their "leave during the transfer" step waited for `chopPose.active`; under the reduced
motion they run with, a whole transfer here can finish inside one or two frames, so no mid-transfer flag is reliably
observable by polling: they now wait for the scene to take the view up (`!scene.pendingPlates`) and then leave, and
test `scene.carried.size === 0` where they tested `!chopPose.active` (the leave while a dish is in the air is this
verifier's normal-motion check). `dish.lifter` is now `dish.food` and `root.userData.onWasabi` is `restsOn`; nothing
else in them changed. HUD layout, score animation,
rules, server, connection, voice, recipes and packages are unchanged.

## What players see

* **Dishes touch what they stand on.** Every model rests on its exact lowest point (every mesh vertex and every rice
  grain instance), measured once per recipe, variant and detail by `foodBounds()` and cached with the template. Before:
  nigiri sank 6–9 mm into the own platter, uramaki 15 mm, the takeout box 83 mm; menus floated 11 mm; tray dishes sat
  from −9.5 to +3.7 mm off their kaiten plates; a nigiri on wasabi was buried 92 mm in the mound. After: 0 mm for all
  162 measured contacts, and the nigiri presses 10.6 mm (own) / 7.2 mm (opponent) into a wasabi mound that squashes softly under it
  (`contact-before.json`, `contact-after.json`). Later recipe changes are picked up automatically.
* **Under the cloche.** A tray dish that would reach through the closed dome where it stands (the chopsticks standing
  in their cup, at an end of a full tray, where the dome is low) is drawn smaller about its base, just enough to clear
  it: its cross-sections at 50-98% of its height are checked against the dome above them, and only dishes whose
  bounds might reach it are checked. With the final recipes this only touches the chopsticks cup at the two end slots
  of a 9- or 10-card tray, drawn at 75-92% of its size there. Dishes dealt while the cloche is down (a round start)
  are simply in place when it lifts; they drop in from above (and a utensil flies back from the plate) only while it
  is fully up, since their way down would pass through the shell, and the cloche waits for them to land before it
  closes (a pending choice covering the tray, or a pass right after). A chopsticks card going back into the hand at a
  pass flies from the plate into the leaving tray: if a choice had closed the cloche, it lifts for the flight first.
  Having no kaiten plate, it lands on the tray floor itself.
* **Wasabi stays in view.** A nigiri stacked on its wasabi sits on the back of the mound, which squashes less under it,
  so the wasabi's face shows below the nigiri's overhang.
* **Chopsticks pick things up like chopsticks.** The pair pivots near the hand, so the tips open and close. A held dish
  is gripped where it can be gripped: bowls and cups (miso, tea, ice cream) by the rim at the side where the wall runs
  towards the hand, one tip inside and one outside, the sticks along the rim; everything else is pinched across the
  food (dishes served on a plate or board by their food, tempura by its basket, sashimi by its board, edamame by its
  bowl, the cup of chopsticks across the cup, below where its sticks lean out), coming in along the piece's own axis so the sticks run along its sides. Where the sticks go comes from the
  real model: `foodOutlines()` in food.ts cuts every triangle (rice grains included) at the grip height, at further
  heights up to the top and at six heights down to 15% of the model's height below the grip, and keeps the outermost
  and innermost point of each cut in 2° sectors (cached per recipe, variant, detail and height). Each closed stick lies against the piece and clear of every
  part of it at the height the stick passes there, allowing for its round section, the pair closing in towards the
  hand and its rise (placed again whenever the neighbours make the pair steeper): it rests against the rice of a nigiri, under a squid's draped fish, beside a 2x2 uramaki group.
  For a rim grip the inner stick runs along the inside of the wall until the wall curves into its path, by which point
  its underside is over the lip and whatever is in the vessel (ice cream scoops);
  the side and how far the inner tip stands off the wall (3 or 8 mm) are chosen on the first grip so the pair climbs
  least (14-20° on desktop with the final recipes, against about 26° through the lip before), and kept. The final
  chopsticks cup is full of sticks leaning out of it, which a rim grip could only clear at about 54°, so it is pinched
  across the cup instead (7-8°). Later recipe changes are followed
  automatically. How a dish is taken (the pinch axis, the rim side) is planned when a grasp starts and kept until the
  next one, so the pair never swaps sides mid-gesture and a carried dish turning towards its slot turns the sticks with
  it. The sticks are posed after the camera and the dishes move each frame, so while the pair holds something that
  moves (lift, set-down, carry, a hovered plate settling) it stays exactly on the grip. They reach in from the viewer's lower right and tilt
  up only as far as needed to pass over the dishes around the one they hold, the kept desserts and, from inside the
  tray, its rim (checked against a full tray and a full
  plate).
  * Select: reach over the dish, open, come down around it, close, lift it off its kaiten plate. The plate stays on
    the tray. A hovered plate lies flat again as soon as its dish is picked.
  * Deselect or another dish: lower it back, open, rise, go to the other dish or back to the rest. Picked again while
    it is being set down, the dish goes back up.
  * Play: at the reveal the held dish goes straight to the platter (up off the plate, across above everything, down
    into its slot), the sticks open and return. A pick that was never held is picked up first. The empty kaiten plate
    clears from the tray; the model lands at exactly the transform of its plate dish, then the plate dish takes over.
  * A held pick that does not reach the plate (miso discarded because two were played) dissolves between the sticks
    with a last wisp of steam instead of being put back and passed on, at a pass or at the round end; the held pick (the
    dish last selected) whose card has left the hand counts as played, so the UI clearing its selection in the same view
    does not set it down first. A dish still in the sticks that was not the pick (another one was chosen and played
    before it was set down) is set down instead. So does a pick whose card leaves the plate before the carry starts (a miso discarded after the bonus
    choices).
  * Chopsticks used as a bonus hop from the platter back into the tray (or into the outgoing tray when the hand is
    passed in the same view).
  * Moves across the table hop: the pair rises straight up off where it was, travels and turns only while it is up (so
    its far end does not sweep through the tea cup beside the rest or dishes on the way) and comes straight down onto
    its goal; opening, closing and straight up or down moves do not hop.
  * At rest the pair lies on the figure rest, diagonally to the right of the platter on desktop (never over the
    rightmost dish) and parallel to the counter edge in front of the platter on portrait.
* **Landing responses by substance**, short-lived and only after a set-down: soups get a ripple and a few wisps of
  steam; ice cream, pudding, tofu and wasabi wobble; sushi settle; props (menu, spoon, takeout box, soy, chopsticks)
  clack with a small hop. Lifting the cloche releases steam from soups and tea. No permanent wiggles: the tray dishes
  no longer breathe, and a held dish holds still. Effects end with their dish and never show under a closed dome; a
  flipped box or a copy shows the effect of its visible face only.
* **Hover** tips the kaiten plate about 11° up towards the guest, pivoting on the far edge of its foot ring (so it keeps
  touching the tray), and presents it 4% larger.
* **Opponents**: a newly revealed dish hops from under the seat's dome onto its platter; a face change (takeout box)
  drops the kraft pail over the dish before the old model goes.
* **Kept desserts** (`players[].desserts`, public; `setPlates` treats a player without it as keeping none, as the
  recipe harnesses that only show plates do). At round end every kept dessert leaves its plate slot and hops to
  the seat's dessert tray (staggered), instead of vanishing with the cleared plate; a dessert played on the round's last
  turn, which goes straight to the kept desserts, is carried there by the sticks. They persist through all rounds,
  join in later rounds, and clear on rematch or when leaving. A match ends when the table empties (the lobby view
  between two matches, or leaving); the scene remembers an empty table until its next update, so a rematch whose
  first view replaces the lobby view before a frame (a hidden tab) still starts clean, with or without kept desserts:
  the local draft is reset and the opponents' seats are built again from that view, so a card id that comes back as
  another dish (or another fruit) never keeps the previous match's model.
  Own seat: a small emerald-lacquer tray in the leftmost
  column of the platter (the dish grid gives up that column while desserts are kept). Opponents: a walnut shelf on top
  of the name placard, above domes and dishes. Trays grow in with their first dessert. The seat bar counts and plate
  inspection are unchanged.
* **Round end** clears the plates in a quick ripple rather than all at once.
* **Menu.** The first-person hands, arms and cuffs that used to hold the paper menu are gone (their meshes and
  materials, the paper-rect sync with main.ts, and the CSS thumb layers): the menu is the plain paper panel with its own
  CSS rise-and-settle opening and drop-away closing. While it is open the table takes no picks or hover. Its close
  button (✕) works now: it lacked `type="button"`, so it defaulted to `submit`, which main.ts's click handler ignores
  (`ui.ts`, one attribute).
* **Framing.** Seated, the camera pulls back just enough that the front of the platter clears the bottom dock, so a
  third row is never hidden under the seat bar. Portrait uses five columns at 0.8 scale shifted right: the whole figure
  (head included) and all three rows are in frame; only the hair bun touches the left edge.

## Timing and correctness

* One queue of timed beats. Beats are planned when they are reached (`expand`), from the state at that moment, so
  a selection change supersedes queued selection gestures, a transfer releases another held dish first, and stale beats
  never act on recycled card ids (a transfer checks it still has the same tray dish object).
* Nothing gates the game. Canvas picks work whenever the tray is open, including while beats run. A backlog (views
  arriving faster than beats play) speeds the queue up to 3x; beyond 8 s of backlog the oldest beats complete at once,
  so the table trails the game by at most about 4 s (8 rapid turns: ~5.4 s after the last view, against ~9.2 s with
  plain proportional speed-up).
* The cloche follows `setCovered` only when no beat is running, so it never comes down on the sticks or a pass; a
  transfer lifts it first if the tray is still covered (late view, reload) or the cloche has started down (a bonus
  answered just after the previous transfer). A pick made in the same moment the tray is revealed (before the cloche
  has started up) lifts the cloche before the sticks reach in; a pick made while the tray is still covered waits at
  the rest and is taken once it is uncovered. Inside the queue the cloche is moved by
  beats on the queue's own clock, so a sped-up or fast-forwarded queue never swaps tray dishes while it is up.
* Reset on a different match, seat order or local player drops every dish, carried model and queued beat; the tray
  refills from the current hand (main.ts does not resend an unchanged hand), and the first plate sync after a reset
  (reload, rejoin) places dishes and desserts without hops.
* Real time: frame `dt` is clamped at 0.25 s (was 0.1 s, which slowed every animation to 40% on a 4 fps renderer).
  Reduced motion runs beats and every easing ten times faster, opens domes instantly, shows no steam or ripples, and
  the loop stops once everything has converged.

## Rendering work

* The loop renders while something moves (beats, converging dishes, domes, sticks, effects, camera, the idle belt) and stops when the table is still. Ambient sway alone keeps it running only when motion is allowed and
  recent frames (ambient ones included, so a renderer that slows down later stops it too) were faster than 1/30 s, so
  on a slow GPU an idle table costs no frames. Pointer parallax over the DOM UI is ambient motion too: it never wakes
  a stopped loop, which only happens under reduced motion (no parallax) or on such a slow renderer; the camera then
  takes the latest pointer position on the next frame something else asks for.
* The shadow map is redrawn only on frames where a shadow caster moved: camera parallax and framing keep frames coming
  but leave the shadows as they are.
* Belt slat matrices are rebuilt only when the belt moves (seated, only during passes).
* `setMenuOpen` (called on every UI render) costs a frame only when the menu opens or closes.
* Effects use small fixed pools (10 wisps, 4 rings) with shared geometry and texture, disposed with the scene.
* Grip measurements happen once per recipe and variant, on its first grip. Cutting triangles replaced casting rays
  (on the pre-polish recipes one ray-cast grip height cost 5-60 ms for most recipes and 150-250 ms for an uramaki).
  On the final recipes, measured in Node on this host (idle, three runs, two orders), the 18 cut heights of a grip
  cost a median of 7-9 ms over all 37 recipe variants, 20-44 ms for the three nigiri (their rice grains), at most
  20 ms for everything else. The dome check (5 heights) only runs for a dish whose bounds might reach the dome: median
  2-3 ms, at most 15-30 ms, once per recipe. Browser timings were not measured separately. Posing the sticks from the
  cached cuts is a few thousand multiply-adds per frame during a gesture.

## Validation

All browser checks ran in a task-owned isolated context against a private dev server, one GPU scene at a time; the
other seats were lightweight socket peers (`scripts/scene-peers.ts`; a peer's special order copies its first played
card it may, as the rules require: four peer-only Dinner for Two games preferring special orders all finished, where
the earlier version stalled on the server rejecting the pick).

* `pnpm check` and `pnpm build` pass; the bundle is 1079.8 kB on `dae673c` with the final recipes
  (the existing chunk-size warning remains).
* `scripts/verify-scene-browser.js`, 55 checks, all pass on the final recipes (`evidence/scene-animation/scene-checks.json`), with the stock
  20 s waits: wasabi stack and squash; reduced-motion dome and prompt idle; chopsticks hold a pinch dish and a rim dish
  (tips at the grip height on both sides, dish lifted off its plate, no stick passing through the held dish by raycast
  against its meshes); a rim taken at an angle is straddled; for every family and every variant (50 dishes over six
  trays, one of them crowded so the neighbours steepen the sticks over a squid nigiri, plus a full plate with two kept
  desserts) each closed
  stick touches the dish (its surface 12-28 mm from the stick's centre line, the stick being 14-16 mm thick there,
  measured all round the side facing the other stick), neither the centre line nor lines 12 mm off it (towards the
  other stick, downwards and upwards) enter the held dish, and no stick passes through the other tray dishes, the
  plate's dishes or, by rays along the sticks' whole bodies, its kept desserts and (for low dishes in the tray's front
  row, closed and open) the tray's rim (with obstacle
  avoidance disabled the neighbour check finds 6 piercing poses; before the crowded tray was added, all 80 sticks
  measured 12-19 mm); no held pair climbs more than 30° from its tips (steepest 23.2°, the squid in the crowded
  tray); resting sticks clear the plate (desktop and portrait, 1 and 11 dishes); deselect; bounded resources across matches (each pass also lists what it drew for the first time: the new
  seat's placard and stand, which replace the old ones); face
  changes (takeout, special order); backlog drain with no tray swap while the dome is up; leaving mid-carry at 2 and 6
  seats then reusing the card id; round-end dessert hop, persistence across rounds, reset on rematch; a dessert played
  on the last turn carried to the kept desserts (not dissolved, never shown twice); a new seat order keeps the hand on
  the tray; a soup carried to the plate lands with its ripple; a held pick carried
  straight to the plate at the reveal; the sticks stay on the grip every frame while lifting and lowering (pinch and rim)
  and during the carry; a dish picked again while it is set down goes back up; a transfer whose card vanished is
  abandoned in place; a clashing miso dissolves in the sticks at a pass and at the round end (the selection cleared in
  the same view); steam rises when the cloche lifts and never shows through a closed dome; the hovered plate keeps
  touching the tray and settles back when the pointer leaves; a hovered dish lies flat once picked and the sticks stay
  exactly on its grip; the open menu blocks picks and hover on the table; chopsticks returning from the plate into the
  tray, also when answered while an earlier pick is still being carried, and leaving the plate when it comes back in the
  hand passed to its owner; turning reduced motion on stops effects in progress; the sticks' bodies never touch the tea
  cup or soy dish on the way from the rest to the tray and back; camera parallax alone does not redraw the shadow map,
  but held sticks re-aiming with the camera do; a dish still in the sticks that was not the pick is not dissolved; the
  wasabi's face shows under its nigiri (seen from the seat, over 80% of its face decal is not behind the nigiri);
  nothing in a full tray of tall props reaches through the closed cloche, also in the first frames of a hand dealt
  under it (rays up from every dish vertex meet the
  shell from inside); a recipe is measured once whatever its dish's scale; portrait keeps the platter's right end on
  screen; after a set-down inside a long frame the sticks open from the landed dish; a beat ending exactly with the
  frame leaves the sticks where it ended; a rematch with the same seats drops the previous game at once (final reveal, lobby and rematch views before one
  frame; a last pick carried to the kept desserts, and one carried to the plate in a game where nobody kept a dessert;
  the opponent's recycled plate and dessert ids show the new match's dishes); a click on the
  passed tray picks nothing; players passed without `desserts` show their plates and keep none; ambient sway runs on over a settled table while
  frames keep up and stops once they slow down; a transfer answered just as the cloche starts closing lifts it first
  (the sticks' bodies never meet the shell); a utensil flying back into a tray that a pending choice covers lands
  before the cloche comes down, and nothing then shows through it; a utensil going back into the leaving tray at a
  pass flies under a lifted cloche and lands on the tray floor; a dish picked as the tray is revealed is raised only under a lifted cloche (and one
  picked while it is covered waits until it is uncovered); after a clashing pick dissolves at a pass the sticks rise out of the tray and go
  home without touching the tray or the closing cloche (a guard: on the round-14 code a probe once saw the old
  straight slide home touch the tray in one frame, but that did not reproduce, so this check could not be shown to
  fail there).
  Checks added after each review round fail on that round's snapshot for the reported reason (round 1, 6cb1590: rim radii
  0.44/0.55 against 0.40, dishes dropped with the dome fully up, tip offset 0.52, a carry to a vanished slot, 6 wisps
  under a closed dome, a 17.7 mm hover gap, the utensil not starting from the plate; round 2, 82ce32f: the inner rim stick through the bowl 16 mm along it, lift tip offsets 0.10/0.11, no
  surviving cloche steam, the plate left tilted after the pointer leaves; round 3, 874c3e8: sticks through the rims of
  miso, ice cream, tea and the chopsticks cup, through uramaki 3/4/5, maki 3 and the takeout box, squid nigiri and eel
  5-10 mm from a stick's centre line, a re-picked dish left at lift 0, a clashing miso set down instead of dissolved, a
  hovered dish gripped at tilt 0.49 with the tips 31 mm off its grip; round 4, b853f35: the steepened squid pierced
  43 mm along a stick, a last-turn dessert dissolved and shown twice for 7 frames, an empty tray after a new seat order,
  no ripple on a carried soup; round 5, f086908: a utensil answered mid-transfer appeared without its flight from the
  plate, 6 effects kept playing after reduced motion was turned on; round 6, 968adc7: closed and open sticks around
  sashimi, edamame and tempura in the tray's front row through its rim about 41 cm along, a spoon passed back in the
  next hand left on the plate beside its tray copy; round 7, 78ea35a: the sticks through the tea cup in 5 sampled frames
  of a reach from the rest and back, all 28 frames of camera-only parallax redrawing the shadow map; round 8, 1cdee44: a
  dish still in the sticks dissolved when another pick was played and clashed, held sticks turning 0.52° with the camera
  at 390x844 without a shadow redraw; round 9, ac6d935 on the final recipes: 113 of 212 wasabi face samples hidden
  behind its nigiri, a recipe measured again at a new scale, the portrait platter's right end at 437.5 px of 390, the
  sticks opening from where the dish was 0.196 above its landing after a long frame, sticks 1.257 off where a beat
  ended exactly with the frame, a rematch carrying 1 dish of the previous game, a click on the passed tray picking and
  dissolving a dish, the chopsticks cup reaching through the closed dome at 9 and 10 cards with 34-232 vertices; and, found on the final
  recipes before round 10, the chopsticks cup held by its rim at 54.5-55°, which only the new climb check catches). Kept desserts became stick obstacles in round 5 as
  a safeguard: in the real desktop and portrait layouts the sticks pass at least 7 cm from them in both versions, so
  that check cannot fail on the earlier snapshot.
* The recipe passes' scene checks against this scene, after the migration of their three internals (see the top):
  all 15 `evidence/polish/*/verify-scene-*.js` pass (5-6 checks each) on the final code, and passed twice in a row
  on the round-11 snapshot;
  `evidence/polish/edamame/lifecycle.html` runs the 55 checks above and its three edamame rounds (all landed, no console errors, 48 textures after every clear;
  geometries after the clears 220, 221, 221 in the last page load, 221 or 220 throughout in others: whether one geometry
  of the idle restaurant is first drawn before round 0 depends on the page load; scenes first settled on the idle
  restaurant gave 225 live / 221 cleared in every round of three runs, each later round first drawing the same 4
  geometries, so nothing accumulates);
  `evidence/polish/sashimi/scene.html`, which passes players without `desserts`, renders and settles.
* `evidence/scene-animation/contact-proof.js`: 162 contacts (own, opponent and tray, every family and variant, flipped,
  special order, wasabi stack, kept desserts on both trays), all within 2.5 mm (all exact except the intended 10.6 mm
  and 7.2 mm wasabi presses).
* `pnpm exec tsx evidence/restaurant/plateau-proof.ts`: 9 plateau and 5 mesh-integrity cases pass (unchanged geometry;
  portrait now uses the 5-column cases).
* `evidence/restaurant/seat-clearance.js` (players now keep two desserts with a full plate): 28/28 cases pass, 2–8
  seats, desktop and portrait, 1 and 11 dishes (`evidence/scene-animation/seat-clearance.json`). The first run found the
  portrait tea cup inside the moved platter; it is now kept clear of the platter's right end.
* Real games, the browser seat against socket peers:
  * 2 seats 1440x900: canvas dome click, canvas dish clicks (rim and pinch grips), Play, transfer, pass, round end and
    a full 3-round game (`after-2p-turn-sheet.jpg`, `after-2p-turn.webm`, `after-desktop-real-final-desserts.jpg`).
  * 8 seats 1440x900: canvas dish click, transfer, 7 opponent reveals, pass (`after-8p-*`).
  * 390x844 touch: dome tap, dish tap, Play, then the rest of the game through the UI driver; 3 rounds, desserts kept
    on both seats (`after-390-real-*`; `after-390-real-final-desserts.jpg` predates the last portrait tweak from 0.85
    to 0.8 plate scale, `after-390-real-open.jpg` and `-rim-grip.jpg` show the final layout).
  * `scripts/verify-game-ui-browser.js` with bonuses and specials, `scripts/verify-scoring-browser.js` watching:
    Dinner for Two (special order, menu order, fruit), Master Menu 3 seats (spoon asks; peers flipping with the takeout
    box), Sushi Go! (chopsticks bonus 5 times, wasabi, pudding). All finished, 0 scoring problems, effects layer drained,
    0 page errors. These games ran ~0.7 s per turn, so the backlog path ran for real; the final 3D state matched the
    authoritative plates and dessert counts.
  * Reloads mid-game resumed the seat with plates and desserts placed directly.
  * After the first review round's fixes, one more Sushi Go! game through the driver (chopsticks bonus 16 times):
    finished, 0 scoring problems, 0 page errors, final plates and kept desserts as the seat bar reports.
  * After the second round's fixes, a Master Menu game with 3 seats through the driver (spoon asks, peers flipping with
    the takeout box): finished, 0 scoring problems, 0 page errors.
  * After the third round's fixes, Cutthroat Combo with 3 seats (peers preferring miso; spoon asks) and My First Meal
    with 3 seats (peers preferring miso and ice cream): both finished, 0 scoring problems, 0 page errors. Contact proof
    (162) and seat clearance (28) were rerun on the final code; `foodBounds` returns identical boxes before and after
    for all 78 recipe, variant and detail combinations.
  * After the fourth round's fixes, Cutthroat Combo with 3 seats (peers preferring miso and pudding; spoon ask):
    finished, 0 scoring problems, 0 page errors; contact proof and seat clearance rerun (162, 28).
  * After the menu hands were removed and the fifth round's fixes: Dinner for Two (special order, menu order) through
    the driver: finished, 0 scoring problems, 0 page errors. In the same game the paper menu opened as a plain panel
    (`after-menu-paper-open.jpg`), the shade covered the table while it was open, and ✕ played the closing animation and
    removed it.
  * After the sixth round's fixes, Master Menu with 3 seats (spoon ask, takeout boxes; peers preferring both): finished,
    0 scoring problems, 0 page errors.
  * After the seventh round's fixes, Sushi Go! with 2 seats (chopsticks bonus 6 times): finished, 0 scoring problems,
    0 page errors.
  * After the eighth round's fixes, My First Meal with 3 seats (peers preferring miso): finished, 0 scoring problems,
    0 page errors.
  * On `dae673c` (final recipes) after the ninth round's fixes: Dinner for Two with 2 seats and Big Banquet with 8 seats
    at 1440x900, Party Sampler at 390x844 touch, all through the driver: finished, 0 scoring problems, 0 page errors
    (`after-final-2p-*`, `after-final-8p-*`, `after-final-390-*`: a dish held mid-game and the final kept desserts).
    Contact proof (162), seat clearance (28/28) and the plateau proof were rerun on the final recipes. These games
    still held the chopsticks cup by its rim; the pinch that replaced it is covered by the scene checks above.
  * After the fourteenth round's fixes (cloche guards, the landing beat, the hop home after a dissolve), Sushi Go! with
    2 seats through the driver (chopsticks bonus used): finished, 0 scoring problems, 0 console errors or warnings.
  * After the fifteenth round's fixes (a pick at the reveal lifts the cloche first, the outgoing utensil on the tray
    floor), Sushi Go! with 2 seats through the driver (chopsticks bonus used twice): finished, 0 scoring problems, 0
    console errors or warnings.
* Staged evidence (`evidence/scene-animation/stage.js`, the real scene with a deterministic table), on the final code:
  desktop with kept desserts, wasabi stack and a 2x2 uramaki held by a pinch (`after-staged-desktop-desserts-wasabi-held.jpg`);
  desktop holding the ice cream by the side of its rim (`after-staged-desktop-rim-grip.jpg`); 390 px with three rows,
  holding the ice cream (`after-staged-390-three-rows.jpg`), all three retaken on the final recipes; cloche steam;
  landing steam. The other real-game images and the recordings (`after-2p-*`, `after-8p-*`, `after-390-real-*`,
  `after-desktop-real-*`, `after-fx-*`) were taken on the pre-polish recipes and before the third review round, so
  their rim grips still take the near rim (the round-3 snapshot's grip).
* `counter-map.js` draws which own-counter cells are on screen; it showed that a three-row platter fills the visible
  desktop counter (no room for a separate dessert board) and that the third row sat under the dock before the framing
  change (`counter-map-desktop-11-dishes.png`).
* `before-2p-desktop-open.jpg` is the 2-seat table on the base scene, for comparison.

## Performance (`evidence/scene-animation/perf.json`)

Measured with `perf-probe.js`, alternating baseline (6dfe001 scene) and new runs under the same load, 1440x900.

* Limiter: the GPU process (a trace showed its main thread ~97% busy, ~97 ms of GPU tasks per frame, against ~22 ms of
  rAF JavaScript). A trivial full-size WebGL canvas ran at 60 fps in the same page, and 4x fewer pixels only took frames
  from ~117 to ~83 ms, so per-draw and shadow work dominate, not fill or the browser pipeline.
* Animated frames: no measurable difference (9.2/9.6/10.8 vs 10.4/11.4/10.8 fps; 356 draw calls each). The same work
  is drawn while things move.
* Idle seated table: the baseline keeps rendering (~17 fps); the new scene renders 0 frames once still.
* Ambient-only frames: new faster in 5/5 pairs (shadow map not redrawn), size inconclusive (+9% to +210%; the spread
  between pairs is larger than the gap).
* Reduced motion: the loop stops ~50 ms after the scene converges, instead of 90 more frames (~5 s here).
* Not measured: other machines. This host's frame times swing about 2x between identical runs.

## Limits and open items

* The chopsticks end in the air: there is no hand model holding them.
* Grip heights are per family (`scene-motion.ts`) and were set from the current recipes; the cuts around them are
  measured, so a recipe change moves the sticks with it, but a recipe that moves its rim or food a lot may want a new
  height. Where a piece is wider higher up than at its grip (a squid's draped fish), the closed stick rests against
  that wider part and its tip stands a little off the rice below.
* The first grip of a nigiri may spend up to about 45 ms measuring it (once per variant per page; rice grains).
* A tall prop at an end of a full tray (the chopsticks cup) is drawn up to a quarter smaller under the closed dome.
* The resource check allows exactly the draws it traced: a cold page uploads 179 geometries at start and 40 at the
  first match, then 2 per later pass (the new seat's placard plane and stand); an earlier report of one extra geometry
  on a first pass did not reproduce in these traces.
* Steam is drawn as camera-facing soft cards; against the bright room it is deliberately faint.
* Opponent reveal hops start from where the seat's tray rests; a spoon gift or a menu draw for an opponent also hops
  from there.
* Effects (steam, ripples) are only for the own table; opponents get the landing wobble and settle without particles.
* The perf numbers were taken before the review-driven fixes (selection planning, dome beats and sync, menu wake-up,
  grip planning and geometry, hover, the camera updating before the sticks), which do not change what a frame draws,
  and before the menu hands were removed, which drew only while the menu was open (none of the measured runs had it
  open).
* A dish whose card leaves the plate while it is already in the air (mid-carry) disappears where it lands.
