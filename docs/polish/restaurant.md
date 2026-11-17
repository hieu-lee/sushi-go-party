# Restaurant polish

Scope: `src/client/scene.ts` (environment, decor, lighting, furniture, plate and tray construction only),
new `src/client/restaurant.ts`, `evidence/restaurant/**`, this document. Animation, reconciliation, picking, camera
layouts, hit proxies, food recipes, rules and networking are unchanged.

## What changed

### Body-form ceramics (user-chosen nyotaimori-inspired direction)

All figures are stylised adult forms in glazed ceramic. There are no live serving people, no explicit anatomy and no
facial detail; heads are smooth ovoids in the Brancusi/Moore tradition. Glazes are ivory with mottled warmth, emerald
pooled at the foot with irregular drips, and coral accents (comb, wrist bangles, a coral cut face on the opponent
fragment).

* **Own plate**: a reclining figure whose flat torso plateau holds the dish grid. The head rests on its side on a bed of
  emerald hair with a coral comb beyond the left end; the near (guest) side swells into shoulder, waist and hip with the
  arm lying along the front edge, a coral bangle and the hand on the hip; the far side stays a nearly straight edge so
  the plate keeps the old footprint towards the belt; the right end is a truncated thigh cleft inside the old footprint.
* **Own counter arrangement** (`placeOwnPlate`): the figure chopstick rest slides along the resting sticks until it clears
  the platter's right end and is scaled so its hip meets them; the placemat grows forward to cover the platter and the
  rest; the soy dish moves fully off the mat (or onto it when the counter is too shallow); platter, rest, tea and soy
  stand on the mat top instead of sinking into it; extra rows slide the platter forward only as far as needed to keep
  it on the counter.
* **Opponent plates**: a torso fragment (silhouette and a truncated neck with a coral cut face, hard-joined below the
  plateau so the junction never lifts it) on a joined hinoki geta stand, sized for the
  8-column, two-row opponent grid and the 1.2-deep stand.
* **Idle hero**: a full reclining figure laid diagonally across the counter, upper body propped on the far elbow, head
  raised (celadon hair, so the landing copy in front of it stays readable), near arm resting along the front, one knee raised, an emerald drape over the far hip. Sushi are composed
  along the torso with shiso, gari and lemon garnish.
* **Counter pieces**: torso vases with ikebana (tokonoma, shelves, island end), torso-silhouette sake flasks, the hero
  figure (shared geometry) as a small sculpture on the back bar, a tiny reclining-figure chopstick rest whose hip carries the sticks, and
  a coral standing-torso knob on every tray dome.

Figures are signed distance fields (capsules, ellipsoids and rounded plan extrusions, smooth-unioned) meshed with naive
surface nets in `restaurant.ts`, shaded with field-gradient normals and vertex-colour glazes. Serving plateaus are
exact planes. Generation uses per-block part culling and far-block skipping; one own-plate master is sculpted and every
other grid size is a nine-slice stretch of it (plateau scales; rim, arms and hips translate; head stays rigid; normals
use the inverse transpose of the stretch Jacobian). The own platter is sculpted only once the seated layout is applied.

### Architecture, joinery and objects

* Layered back wall: light hinoki koshi-ita board wainscot with cap rail (kept light, with a warmly lit kitchen beyond
  the doorway, because the landing copy sits in front of the lower back-left walls), plaster upper wall, chamfered posts, a nageshi head rail
  with wedged joint blocks, kumiko asa-no-ha transoms (ranma) in every bay, coffer beams and battens on the ceiling.
* Garden window with sill, half-drawn shoji and a rolled bamboo sudare with coral ties.
* Chef's back bar: hinoki cupboards with walnut-framed washi sliding doors and brass pulls (kept light so the DOM
  wordmark reads against it on phones), hinoki top, isshobin sake bottles with blank washi labels,
  torso flasks, celadon cups, stacked bowls, straw-wrapped komodaru casks and the figure sculpture on a walnut plinth.
* Tokonoma alcove (raised board, lacquer edge, lintel, scroll, torso vase ikebana, celadon incense burner), staggered
  chigaidana shelves with an upper washi cupboard, a framed kitchen doorway with warm glow and the noren, a six-panel
  gold-leaf folding screen (procedural pine, mist and seigaiha), bamboo planters, hinoki-framed shoji on both side
  walls. The back-left corner (behind the DOM wordmark) stays light plaster with no post or planter, as before.
* Counter: walnut nosing, slatted tategoshi fascia, recessed emerald toe kick, brass foot rail on brackets.
* Belt: crescent conveyor plates (leading edge nests into the next plate; a slight lift avoids coplanar overlap on the
  curves), steel rails with rubber inlays.
* Chef island: hinoki work counter with cutting board, yanagiba knife, salmon and tuna blocks, sharkskin grater with a
  wasabi root, hangiri with brass hoops and paddle, tezu bowl, family-colour plate stacks, a low moribana, a hinoki rice
  chest at the left end (behind the landing headline) and a torso vase with an iron kettle and cups at the right end; two refrigerated neta cases on light hinoki bases (ice bed, fish blocks on haran leaves, ikura
  bowl, sloped glass, steel frame) facing the guests. The tall vase sits at the right island end so far seats stay visible and the landing copy keeps a light ground.
* Seats: own hot-water tap with drip tray, condiment caddy (gari box, cruet, matcha tin) and oshibori; opponents get a
  tap and caddy near the seat centre (at 8 seats the neighbours' seat ends reach into the own counter), a geta stand and
  a stool with splayed legs, brass foot ring and seigaiha cushion. At 8 seats the neighbours' placemats run under the
  ends of the own mat, as before; the own mat now draws with a depth offset so their coplanar tops no longer z-fight.
* Trays: brass corner fittings and carrying grips, gilded border on the hinoki inlay, a gilded foot ring on each dome,
  coral glaze collar under the torso knob. Kaiten plates gained a foot ring and raised rim (well height unchanged).

### Lighting

Custom warm image-based light (dark wood room, glowing lanterns and shoji, bright garden window) replaces the neutral
RoomEnvironment, so glazes reflect lanterns and the window. Warm hemisphere and soft-shadow key, cool garden rim from the
window, warm fill, three lantern point lights (same count as before), additive glow cards on lanterns, warm fog. Room
shells receive but do not cast shadows.

## Resources and lifecycle

`RestaurantKit` caches and owns every set-dressing material, texture and geometry (including tray, dome, kaiten-plate
and platter caches) and `SushiScene.dispose()` calls `kit.dispose()`. Static set pieces are merged per material by
`Batch`; the fascia is one instanced mesh. No sprites (their shared geometry would outlive dispose). Own and opponent
platters are sculpted lazily on the first seated layout and pre-warmed in idle callbacks (cancelled on dispose).

## Validation

* `pnpm check` and `pnpm build` pass (bundle 790 kB vs about 751 kB before; the existing chunk-size warning remains).
* Plateau proof (`pnpm exec tsx evidence/restaurant/plateau-proof.ts`, output in `plateau-proof.json`): for the own
  plate at 5x1, 5x2, 5x3, 4x1, 4x2, 4x3 and 6x1, the opponent plate at 8x2 and the hero composition, no vertex inside any
  dish footprint rises above the plateau (maximum rise 0). Footprints are the largest measured recipe extents at each
  dish scale (own 0.30 x 0.27, opponent 0.24 x 0.21, hero per item).
* Mesh integrity (same script): the own master, a nine-slice 4x3 resize, the opponent platter, the hero and the
  chopstick rest are each one connected piece, closed (no open edges), consistently wound (no edge shared in the same direction) and have no
  inverted triangles. Quad winding follows the grid topology; the diagonal is chosen to avoid folded triangles. One
  sliver in the crease under the own plate's front arm disagrees only with its summed normal and is reported separately.
* Hero sushi rest on the figure's plateau by their exact lowest vertex (every mesh and rice-grain instance; now via
  the cached `foodBounds` in `food.ts`, see `docs/polish/scene-animation.md`), measured at -0.13 to +0.05 mm before
  the 2% breathing allowance.
* Own counter (`own-counter-placement.json`): desktop and 390 px portrait, idle and 1–3 plate rows. Stick-to-rest gap
  2.5–2.7 mm (raycasts along both sticks), no platter vertex inside the rest, the soy dish never touches the rest, and
  every object is either fully on the mat top or on the counter clear of the mat. The platter stays within the counter
  except a 2 mm edge overhang at 11+ dishes on desktop, where a 3-row platter is deeper than the counter.
* Seat clearance (`evidence/restaurant/seat-clearance.js`, run in a dev-server page; output in `seat-clearance.json`):
  for 2–8 seats on desktop and 390 px portrait, with a one-row and a three-row own plate, every triangle of every
  counter object is rasterised into a 1 cm plan grid with per-cell height ranges; no object of one seat overlaps an
  object of another seat by more than 1 mm, and every placemat overlap is drawn with the own mat's depth offset. The
  baseline layout fails the same check at 8 seats: the own chopsticks run into the right neighbour's seat pieces, which
  also sink into the own mat on both sides.
* Scene lifecycle (`scripts/verify-scene-browser.js` with a 240 s wait, `scene-lifecycle.json`; the scene pass later
  made reduced motion settle by convergence, and the extended script runs with the stock 20 s deadline): nigiri on wasabi,
  reduced-motion dome opening, bounded geometry counts across three matches, and leaving mid-transfer with 2 and 6 seats
  all pass. The stock 20 s deadline also times out for the unmodified baseline on this GPU.
* Real gameplay in an isolated task browser against a private dev server with socket bots: 2 seats (closed dome, open
  tray, plate filling to two rows) and 8 seats, at 1440x900 and an emulated 390x844 touch phone, plus
  idle landing on both. Before/after screenshots and a close-up mesh gallery (front, oblique, side, top views of every
  ceramic) are in `evidence/restaurant/`.
* Performance (`perf-comparison.json`): draw calls 369 vs 361 (2 seats) and 597 vs 535 (8 seats); rendered triangles
  491k vs 394k and 664k vs 503k per frame (food recipes are unchanged, so the increase is set dressing); 0 geometries left after dispose in
  both. Frame-time medians on this WSL iGPU swung about 2x between identical runs, so no frame-rate claim is made.
  These numbers were taken before the last placement fixes, which removed geometry rather than adding it.

## Limits

* Figure generation is CPU work at start-up (hero) and in idle time (seated platters). On this WSL test machine the
  hero takes about 0.4–0.6 s and the own master
  0.35–0.6 s (warm Node timings); nine-slice resizes take 40–50 ms.
* On 390 px portrait the own plate's head used to lie beyond the left screen edge. The scene pass
  (`docs/polish/scene-animation.md`) now uses five columns at 0.8 scale, shifted right, so the figure stays in frame;
  only the hair bun touches the edge.
* Multi-row own plates slide towards the guest to stay on the counter; this differs slightly from the old per-row offset
  (2 rows: 0.09 further forward on desktop).
* Glaze boundaries are vertex colours, so they are soft rather than razor sharp.
* Dishes on the own, opponent and kaiten plates used to be placed by their origin, so rice grains dipped into the
  glaze. The scene pass now rests every dish by its exact lowest point (`foodBounds`), measured by
  `evidence/scene-animation/contact-proof.js`.
* The plateau proof uses the dish footprints measured from the current food recipes plus a margin; a recipe that grows
  past its card footprint would need the proof rerun.
