# Fruit polish

Scope: `src/client/food-assets/fruit.ts` (exported recipe `fruit`, unchanged), evidence in `evidence/polish/fruit/`, and this note. No shared files changed. No textures were added under `public/assets/polish/`. All textures are small procedural canvases painted once and cached.

## References used

- Official card crop `public/assets/reference/fruit.png`. The same card is printed on page 9 of `references/official-rules.pdf` (page index 8, printed page 16, the Desserts guide). Its card frame was rendered at 900 dpi (`evidence/polish/fruit/official-card-900dpi.png`). The dish is cropped from that render to `official-card-dish.png` (710 by 550 pixels), and the two fruit icons at the top of the card to `official-card-icons.png`. A 1800 dpi render was used to read the faces. It holds no more detail than the 900 dpi one, because the art is built from small raster tiles.
- Rules text (`references/official-rules.txt`): "At the end of the game, all players score the 3 types of fruit: watermelon, orange and pineapple. Add up and score the icons at the top of your cards". So the scored information on a fruit card is its two icons.
- `src/game/catalog.ts`: `FRUIT_CARD_ICONS` lists six variants, the two icons printed on each card: 0 watermelon and watermelon, 1 orange and orange, 2 pineapple and pineapple, 3 watermelon and orange, 4 watermelon and pineapple, 5 orange and pineapple. The rulebook card shows variant 3 (watermelon icon top left, orange icon top right).

## What the card shows

A plain cream plate (about #efefce in the card's middle tones) on a grey counter holds three glossy, squishy fruit characters:

- **Watermelon**, at the back left, leaning in toward the pineapple with its inner end raised by about 20 degrees. It is a thick half-round slice standing on its round edge, with the straight cut on top. Its front face is deep red flesh (about #c80000). A crescent of pale yellow-green rind and then lime rind runs along the round edge, thickest at the bottom and thinning toward the ends of the cut. Its face: a black dot for the left eye, a black "<" wink for the right eye (pointing toward the pineapple), a white toothy grin with a flat top, a round bottom and three small grey dots, dark red dashes under each eye and a small pink shine mark outside each eye.
- **Pineapple**, in front in the middle. It is a tall egg-shaped body, widest a little below its middle, covered in a lattice of puffy orange diamond scales with pale golden lines and a small cream spot on each scale. It is deeper orange toward the bottom. A bright lime crown of broad, thick leaves fans out from its top. Its face: squeezed "> <" eyes, a small wavy "w" mouth, red-brown cheeks with dark dashes and peach shine marks, and the face spans nearly the full width of the body.
- **Orange**, at the back right, leaning in like the watermelon. It is a half-round wedge of smooth orange peel (about #fe7106) with the cut on top, a little lighter along the top. Its face: a ">" wink for the left eye (pointing toward the pineapple), a black dot for the right eye, a small curved smile, and red cheeks with dark dashes and peach shine marks.

The card's top icons are the same watermelon and orange characters, drawn as flat half-moons.

## Variants

The card's dish shows all three fruits, but the card's score comes only from its two icons, and the six catalog variants differ only in those icons. So the plate holds exactly the variant's two icon fruits, each the card's own character for that fruit, so that a player can read the scored icons at table scale. The previous model also put the two icon fruits on the plate.

Each fruit takes its place on the card's dish:

- Two wedges (variants 0, 1 and 3) stand on the left and right, leaning toward each other with their inner ends raised by 10 degrees and their faces turned 16 degrees toward the middle. Their inner tips are 0.03 apart. For variant 3 the watermelon is on the left and the orange on the right, as on the card and in the card's icons.
- A wedge with a pineapple (variants 4 and 5): the wedge stands at the back on its card side (watermelon left, orange right), leaning toward the pineapple with its inner end raised by 21 degrees. The pineapple stands in front, offset to the other side, as on the card.
- Two pineapples (variant 2) stand side by side at 0.88 of the normal size, turned slightly toward each other.

When a second copy of a wedge takes the other side, its face is mirrored, so every wink still points toward the middle of the plate, as both winks do on the card. `check.html` verifies this on the built meshes.

Missing or unknown variants (none, -1, 6, 2.5, NaN) build variant 3, the rulebook card's own icons. The previous recipe also fell back to variant 3.

## Visual changes

Before, the plate was ivory with a coral band, which the card does not have. The watermelon was a pointed triangular wedge standing on its point with pale pink flesh. The orange was a round slice standing on edge with its segments facing forward. The pineapple was a pale yellow egg with a spiky crown of thin cones. All three wore the shared generic face (`Builder.face`), not the card's expressions. A model had 9 to 14 draw calls.

Now:

- **Wedges.** Each wedge is one closed mesh: a half-round slab whose edge has a superellipse cross-section, so the front and back faces are broad and gently domed and the edge is rounded, with a flat cut on top that shares the shell's boundary vertices. The watermelon has a radius of 0.255 and is 0.156 thick, with flatter faces. The orange has a radius of 0.235 and is 0.184 thick, with a rounder, boat-like body. Each stands on its round edge with its lowest point 0.0015 into the plate floor, at any lean, because the half disc's centre stays one radius above its contact point.
- **Wedge textures.** Each wedge kind has one canvas atlas (1024 by 784) with three regions: the front face, which carries the face, the back face and the cut. The front and back faces are projected straight along the slab, so the face is undistorted from the front. Gutters around each region stop mipmaps from bleeding between regions. The watermelon's flesh and pale band are discs whose centres sit above the cut, so its rind is 0.24 of the radius thick at the bottom and 0.15 at the ends of the cut, as on the card. The cut gets the colours the faces have along the cut, so there is no seam at the crease. The orange's cut is juicy orange flesh with faint segment lines, a pale pith band and a peel rim that follows the cut's real superellipse outline. A mirrored wedge flips its texture coordinates.
- **Faces.** The card's three expressions are painted on the textures with canvas strokes: the watermelon's dot eye, "<" wink, white toothy grin, cheek dashes and pink shine marks; the orange's ">" wink, dot eye, smile, red cheeks, dashes and peach shine marks; and the pineapple's "> <" eyes, "w" mouth, red-brown cheeks, dashes and shine marks. The eye strokes are 0.016 to 0.02 food units wide, a little bolder than the card's, so they read at table scale.
- **Pineapple.** An egg-shaped body 0.56 tall and 0.41 wide, widest a little below its middle with a small flat base, as on the card. It is covered in a lattice of 10 diamonds around and 7 rows up. On high detail the geometry is pushed out over the middle of each scale and in along the lattice lines, by up to 0.0028, which gives the card's scalloped outline. On both detail levels a bump map gives each scale its puffy shading. The colour texture (1024 by 468, isotropic at the face's radius) paints each scale with a light upper-left and a darker lower-right, pale golden lattice lines, a cream spot, a deeper orange toward the base and a warmer top. The face is painted round the body in surface units, so its eyes reach about 52 degrees round each side, as on the card.
- **Crown.** Twelve closed, lens-thick leaves with pointed tips that curl outward: two tall upright ones in the middle, four inner leaves tilted about 30 degrees and six outer leaves tilted 50 to 60 degrees. More of them point to the sides than to the front and back, so the crown reads as the card's fan from the front and still looks full from the sides and the back. They are shaded by vertex colour from a dark green base to bright lime tips with lighter edges. Their bases meet inside the top of the body, so the crown has no gap in its middle from above.
- **Plate.** A glossy cream plate (radius 0.431) with a foot ring standing on y = 0, a flat floor at height 0.026 out to radius 0.32, and a low rounded rim. The coral band is gone.
- **Colour.** The palette was tuned by sampling rendered pixels against the card in a registered card view (`sample-colours.py`). With variant 4 the medians are: watermelon flesh #c60014 against the card's #c80000, rind and crown #89c531 against #88e106, pineapple #f8a736 against #fda40d, plate #ece9cf against #efefce. The renders are a little less saturated than the print, because the scene's lighting and tone mapping desaturate the brightest areas.

## Coordinate contract and footprint

The plate is centred at x = z = 0 with its base at y = 0, and the faces look toward +z. Bounds (`check.json`, `before-metrics.json`):

| | Before | After |
| --- | --- | --- |
| x extent | -0.562 to 0.562 (watermelon pairs) | -0.503 to 0.503 (watermelon pair) |
| z extent | -0.5 to 0.5 | -0.43 to 0.43 |
| top y, wedges only | 0.454 to 0.519 | 0.3 to 0.324 |
| top y, with a pineapple | 0.779 | 0.696 (two pineapples), 0.788 (one) |

The overhanging wedges reach a little past the plate, as they do on the card, and the footprint stays inside the old one. The model is lower than before except for a single pineapple, which is 0.009 taller. `check.html` copies the hand tray's closed dome and slot layout from `scene.ts` (the same copy as the wasabi and chopsticks checks) and measures the largest height of any vertex above the closed dome, over hands of 1 to 10 cards. The worst case is now 0.036 below the dome (variants 4 and 5). The old pineapple variants came within 0.016 of it.

## Resources and performance

- Materials: `fruit-plate`, `fruit-watermelon`, `fruit-orange`, `fruit-pineapple` and `fruit-crown`. Textures: `tex:fruit-watermelon`, `tex:fruit-orange`, `tex:fruit-pineapple` and `tex:fruit-pineapple-bump`. All keys carry the dish name. No shared food-core material or texture is used or changed (the shared melon, orange, pineapple, crown, ivory, coral and face materials are no longer used by this recipe).
- `compact` merges the geometry by material: 2 to 4 draw calls per variant (before: 9 to 14).
- Triangles on high detail: 13.8k for two wedges, 25.5k for a wedge and a pineapple, and 37.2k for two pineapples (one pineapple body is 12.6k, its crown 4.2k, a wedge 5.1k, the plate 3.6k). On low detail: 2.4k, 3.6k and 4.7k (before: 5.2k to 16.8k on both levels, as the old recipe ignored the detail level). Opponent plates use low detail. Every per-level count is in one typed table (`DETAIL`).
- Textures are painted with vector canvas drawing, not per pixel. A first version painted per pixel, and builds that painted a texture took 0.7 to 1.8 seconds. Cold builds after `disposeFoodResources()`, which repaint the textures, now take 24 to 38 ms on high detail and 8 to 12 ms on low detail, and warm builds of another variant take 15 to 23 ms (`check.json`).
- The recipe runs once per variant and detail level and holds no per-frame state. A pineapple's body and leaf geometries are built once per recipe call and shared by both pineapples of variant 2 before merging. Clones share the merged geometry and materials.

## Checks run

- `pnpm check` (`tsc --noEmit`): pass.
- Render harness `evidence/polish/fruit/harness.html` on a task-owned Vite dev server (its own port, and a cache directory in a task temp folder). It renders only `createFood('fruit', variant)` with the scene's hemisphere, key, rim and fill lights, the scene's room environment intensity and ACES exposure, and a shadow-receiving ground. `mode=variants` renders every catalog variant from the front, the card angle, an oblique and the table camera. `mode=views` shows front, card angle, oblique, both sides, back, back oblique, top, table camera and underside views. `mode=macros` shows close-ups of each fruit from the front and both obliques, the top surfaces, the contact points from the front and the back, and the plate rim. `mode=card` renders an orthographic view registered on the card's plate ellipse (centre 354, 357; half-width 249 pixels; about 37 degrees above the table) beside the official dish crop. Each view was checked for floating parts, intersecting surfaces and missing faces. One real defect found this way was fixed: a gap in the pineapple's lattice at the back of the body, from a mistake in how the diamond cells were listed.
- Evidence: `before-variants-high.png`, `before-variants-low.png`, `before-views-high.png`, `before-views-low.png`, `before-card-compare.png`, `after-variants-high.png`, `after-variants-low.png`, `after-views-high.png` (variant 4), `after-views-low.png` (variant 4), `after-views-high-v0.png`, `after-views-high-v2.png`, `after-macros-high.png` (variant 4), `after-macros-high-v3.png`, `after-macros-low.png` (variant 5), `after-card-compare.png` (variant 3), `after-card-compare-v4.png`, `after-card-compare-low.png` and `official-comparison.png`.
- Geometry checks on the real merged meshes for all six variants at both detail levels (`check.html`, result `check.json`, all pass):
  - Each merged mesh is split into its connected pieces. Every wedge, pineapple body, crown leaf and the plate is a closed, consistently wound shell with positive volume: every edge is used exactly twice, once in each direction. Each variant has the expected number of pieces of each fruit (for example 12 leaves per pineapple). Vertical rays cross every wedge and pineapple body an even number of times. Every triangle faces the same way as its vertex normals. No attribute is NaN.
  - Every wedge and pineapple body has its lowest point at the floor height less the 0.0015 sink, touches down on the flat floor (contact radius 0.14 to 0.29, the floor is flat to 0.32), and no vertex sinks deeper into the plate. No crown leaf dips into the plate.
  - Fruit do not pass through each other: no vertex of one fruit lies inside another fruit's solids (a pineapple counts as its body together with its crown).
  - Every wedge's open eye is on its outer front side, so every wink points toward the middle of the plate, including the mirrored copies.
  - The model stays at least 0.036 below the closed hand-tray dome. The draw-call count, the base at y = 0 and the footprint within 0.52 of the centre are checked. Clones share geometry and materials. The six variants build six different models, and unknown variants build variant 3.
- Actual table scale in a real `SushiScene` at 1600 by 900 (`scene.html`): all six variants in the hand tray, variants 3, 4 and 2 on the own plate, and fruit on opponent plates, with two and six seats, with the dome open and closed, and with a 10-card hand of fruit. Evidence: `before-table.png`, `after-table.png`, `table-zoom-compare.png`, `before-table-6p.png`, `after-table-6p.png`, `table-6p-opponent-zoom.png`, `before-table-covered-full-hand.png`, `after-table-covered-full-hand.png` and `after-table-full-hand.png`. At table scale every variant is told apart at a glance in the hand tray and on the own plate, the faces read on the own plate, and on the far low-detail opponent plates the fruit still read as watermelon, orange and pineapple.
- `scripts/verify-scene-browser.js` in the task-owned page at 640 by 400: all 5 checks pass (`verify-scene.json`). The idle scene's decor builds `createFood('fruit', 4)`. The fruit copy of that script (`verify-scene-fruit.js`, result `verify-scene-fruit.json`) passes all 6 of its checks: every variant on the own plate and in the hand tray shows its own model (it reads the createFood template each dish renders, not only the card key), a variant change swaps the model, the dome opens, seat resources stay bounded (243 geometries in every match), and the 2-seat and 6-seat transfers work with card id reuse.
- `compose-comparison.py` trims the screenshots and rebuilds the comparison sheets. `sample-colours.py` measures the colour medians from a card-mode screenshot.
- The rules and room suites were not run. This change touches only an isolated visual recipe.

## Review

Three independent Codex reviewers (gpt-6.1-sol, reasoning effort xhigh) review the uncommitted diff before commit. Each batch is fresh, and clean reviews from a failed batch are not reused.

- Batch 1 (geometry, contract and performance; card fidelity, variants and visual quality; maintainability, types and test gaps): two clean. The third found a real test gap: `verify-scene-fruit.js` claimed to check every variant in the hand but only read the own plate. It now reads the model each plate and hand dish renders, and passes.
- Batch 2 (a fresh set of three with the same angles): all three returned clean. The commit followed this batch.

## Limitations

- The plate holds the variant's two icon fruits, not the card's three-fruit dish. This keeps the scored icons readable at table scale, but the rulebook card's own variant (watermelon and orange) has no pineapple, unlike its art.
- The card art is low resolution, so the faces' strokes, the watermelon's grin and the cheek marks are interpreted from a few pixels.
- The card is an illustration with its own perspective. The wedges lean less than the card's (10 degrees when two wedges lean on each other), so their inner tips do not cross.
- The rendered colours are a little less saturated than the print, mainly in the lime rind and crown, because the scene's tone mapping desaturates bright, saturated colours.
- The scene still puts every hand dish on its own small round plate, so the cream plate sits on a scene plate in the hand tray. Changing that is outside this task.
- The menu icon atlas is not regenerated here. The parent regenerates it after integration.
