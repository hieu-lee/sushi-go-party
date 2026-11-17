# Takeout box polish

Scope: `src/client/food-assets/takeout-box.ts` (exported recipe `takeoutBox`), `src/client/food-assets/flipped.ts` (exported recipe `flipped`, the face-down card), evidence in `evidence/polish/takeout-box/`, and this note. No shared files changed. No textures were added under `public/assets/polish/`. The only textures are small procedural canvases drawn at run time.

## References used

- Official card crop `public/assets/reference/takeout-box.png`, and a 900 dpi render of the same card from `references/official-rules.pdf`, page 8 (index 7). The render is saved as `evidence/polish/takeout-box/official-card-900dpi.png`. Its art area is cropped to `official-card-art.png`, and the main box alone (without the small copy in the card's top-left corner) to `official-card-dish.png`. The card art is a set of small raster tiles (130 by 73 pixels each), so the re-render is sharper but holds no extra detail.
- Rules text (`references/official-rules.txt`): "TAKEOUT BOX. USE WHEN PLAYED. FLIP OVER ANY PREVIOUSLY PLAYED CARDS. THEY ARE NOW WORTH 2." `src/game/catalog.ts` lists no takeout box variants. The three cards carry the bonus-action order numbers 10, 11 and 12 (`ACTION_ORDER_NUMBERS`), which the engine keeps as the card's order, not its variant, and the art is the same on all three. So one model covers every card, and any variant value builds the same model. The scene draws every face-down card with the `flipped` recipe and no variant.
- Colours were sampled from the card crop. They are seen through the card's hazy lid, so the model's colours were then tuned by sampling the rendered pixels at the card's viewing angle, as described below.

## What the card shows

A hot pink plastic bento with two tubs side by side: a narrow one on the left (about a third of the width) and a wide one on the right. The tubs narrow toward their base, so there is a V-shaped notch between them below a shared, rounded rim. A tall clear lid with rounded top edges sits on the rim. It hazes the food a little and shows bright white lines along its top edges, its corners and a bead just above the rim.

The left tub holds three shiitake (two pale mauve caps and one dark maroon cap, with cream stems), green lettuce, a big orange flower-cut carrot slice and a pale peach piece under it. The right tub holds bright green lettuce, a red tomato piece, a fat orange shrimp tempura standing up with its red-orange tail fins at the top and a small happy face (dark eyes, a white grin), two yellow lemon slices in front, and a large onigiri. The onigiri is a rounded rice triangle with two thin dark nori stripes that follow its upper edges over the apex. Its face has two brown eyes, pink cheeks with white ticks and a large round open mouth, pink above and deep red below.

## Visual changes

Before, the takeout box was a dark red lacquer bento with its lid standing open behind it. It held a rice mound with a red square, two tamago blocks, a salmon slab and a kamaboko, and the box itself had a face. The open lid reached 0.158 below the base and 0.47 behind the centre, outside the coordinate contract. None of the card's design was there. The face-down card was a tall kraft oyster pail with a wire handle, a coral circle and a sleepy face.

### Takeout box

- **Tray.** Two tubs and one rim, all built as offset surfaces of rounded rectangles with analytic normals. Each tub has a sloped outer wall with a rounded foot, an inner wall that runs parallel to it with a rounded lip at the top and a fillet at the floor, a base and a raised floor at 0.07. The rim has a rounded outer edge (0.032 thick, 0.018 overhang) and flat top and bottom faces with the compartment openings cut out. The wall sweeps, the rim faces and the caps are built from the same outline rings, so their seams share exact vertices. The tubs touch under the rim and part toward the base, which gives the card's notch. The plastic is a glossy hot pink (`takeout-box-plastic`).
- **Clear lid.** A thin shell swept from the same rounded-rectangle outline: a short skirt on the rim, a small bead, a shoulder, a wall that leans in and a rounded crown with a flat top at 0.455. Each vertex carries its own alpha: about 0.08 on the walls and the top, 0.5 on the bead, up to 0.44 along the crown, and more on the rounded corners. So the lid reads like the card's clear plastic, with bright lines on its edges and the food visible through it. The material (`takeout-box-lid`) is transparent, does not write depth and casts no shadow.
- **Onigiri.** A pillow-shaped rounded triangle (0.32 wide, 0.355 tall and about 0.17 thick at its base) with a rice texture and bump map. Its outline is the triangle grown by a round of 0.065, found exactly with a signed distance. The two nori stripes are bands on its front face that follow the outline 0.012 to 0.026 and 0.038 to 0.052 inside the edge, over the apex and down both sides. They are sampled finely along and across (72 by 3 cells) on both detail levels, so they follow the low-detail body's large facets instead of cutting under them. The face is laid onto the curved rice: glossy domed brown eyes with shines, pink cheeks with two white ticks each, and a round pink mouth with a deep red lower half.
- **Shrimp tempura.** A 0.32 tall batter body, thick at the base and tapering upward, with crumb bumps and golden vertex colours, two red-orange tail fins at the top, and a small face: dark domed eyes, a white grin and orange-pink cheeks.
- **Garnish and sides.** Ruffled lettuce leaves stand behind the shrimp and the onigiri and at the back of the right tub. The left tub has a bunched lettuce cushion at the back with the three shiitake on it, and a tamagoyaki block in front with a five-petal carrot flower reclining on it. A tomato half sits between the lettuce and the shrimp, and two textured lemon slices stand in front, one leaning on the shrimp and one on the onigiri.
- **Colours.** The scene's lights and ACES tone mapping wash out bright albedos, so the food colours were set darker and more saturated than the card samples, then checked by sampling the rendered pixels at the card angle. For example, the carrot petals render about `#feb377` against the card's `#fdb067`, and the tamago about `#f2d595` against the card's `#f8d89f`.
- **Low detail.** Opponent plates use it. It keeps every item but uses fewer segments everywhere and leaves out the eye shines and cheek ticks. Decals keep two rings, so the wide cheeks and the mouth follow the curved rice. The face and stripes still read on the far plates.

### Face-down card

The face-down card now matches the takeout box: the same pink two-tub tray, closed under a frosted white lid (top at 0.34), and wrapped by a wide kraft paper sleeve (0.38 wide) from the front wall over the top to the back wall. The sleeve has real thickness, closed side edges and ends, and it sits 0.0008 off the lid so it never fights the lid surface. It wears the same sleepy face as before (`Builder.face`, expression `sleepy`, with blush). Nothing inside shows, so the model reveals nothing about the dish it hides. The kraft colour keeps the link to the tan chip the UI uses for face-down cards. The exported name and the scene's contract are unchanged: `createFood('flipped')` with no variant.

## Coordinate contract and footprint

Both models are centred at x = z = 0 with the base at y = 0, and they face +z. Bounds from `check.json` and `before.json`:

| | Before | After |
| --- | --- | --- |
| Takeout box x | ±0.400 | ±0.400 |
| Takeout box y | -0.158 to 0.398 | 0 to 0.455 |
| Takeout box z | -0.470 to 0.292 | ±0.280 |
| Face-down x | ±0.250 | ±0.400 |
| Face-down y | 0 to 0.768 | 0 to 0.343 |
| Face-down z | ±0.268 | ±0.280 |

The takeout box keeps the old width and now stays inside its 0.80 by 0.56 tray footprint. The face-down card takes the same footprint as the takeout box and is much lower than the old pail. Both fit inside the scene's pick proxy (1.05 by 0.62 by 1.0). A 10-card hand of takeout boxes fits the hand tray without overlap, and the closed dome hides all of them (`after-table-full-hand.png`, `after-table-covered-full-hand.png`).

## Resources and performance

- Keys carry the dish name. Materials: `takeout-box-plastic`, `takeout-box-lid`, `takeout-box-food`, `takeout-box-gloss`, `takeout-box-lettuce`, `takeout-box-rice`, `takeout-box-lemon`, `takeout-box-tamago`, `flipped-lid` and `flipped-kraft`. Textures: `tex:takeout-box-rice`, `tex:takeout-box-rice-bump`, `tex:takeout-box-lemon` and `tex:takeout-box-tamago`. The face-down card reuses the takeout box's plastic and the shared face materials of `Builder.face`. No shared food-core material is changed.
- `compact` merges the takeout box into 8 draw calls at both detail levels (before: 13 on high detail, 12 on low). The face-down card has 5 (as before).
- Triangles: takeout box 19,802 on high detail and 5,688 on low (before: 11,036 and 4,376); face-down card 5,828 and 2,192 (before: 1,240 at both levels). There are no instanced grains; the rice is a texture with a bump map.
- Decals and nori stripes are laid onto their bodies with a small grid index of front-facing triangles (`FrontView`), not with a raycaster, and sphere seams are welded with numeric position keys. Timing showed brute-force raycasts taking most of the first build time, and a later performance trace showed `mergeVertices` taking a third of what remained, so both were replaced.
- Build cost (`perf.json`): cold builds of the old and new recipes and of the polished tempura recipe were interleaved in one page under the same load. Medians on high detail: new takeout box 35 ms, tempura 37 ms, old takeout box 13 ms; on low detail: 22, 16 and 15 ms. The face-down card takes 5 ms (high) and 5 ms (low) against 2 ms before. Other tasks were using the machine during this run, so compare the rows with each other rather than with numbers from other notes.
- The recipe runs once per detail level and keeps no per-frame state. Clones share the merged geometry and materials (`check.json`, `clonesShareResources`).

## Checks run

- `pnpm check` (`tsc --noEmit`): pass.
- Render harness `evidence/polish/takeout-box/harness.html` on a task-owned Vite dev server (its own config and cache folder in a task temp directory). It renders only `createFood('takeout-box')` or `createFood('flipped')` with the scene's hemisphere, key, rim and fill lights, the scene's room environment intensity and ACES exposure, and a shadow-receiving ground. It shows front, card angle, oblique, both sides, back, back oblique, top, table camera and underside views at high and low detail, close-ups of the onigiri face, the shrimp face, the left tub, the nori over the apex, the lid corner and bead, the rim over the divider, the tub notch and the base contact, and close-ups of the face-down card's sleeve. `hide=takeout-box-lid` renders the packed food without the lid. Each view was checked for floating parts, intersecting surfaces and missing faces. A card mode renders the card angle beside the official art. Evidence: `before-views-high.png`, `before-views-low.png`, `before-macros-high.png`, `before-card-compare.png`, `before-flipped-views-high.png`, `before-flipped-views-low.png`, `after-views-high.png`, `after-views-low.png`, `after-views-high-no-lid.png`, `after-macros-high.png`, `after-macros-low.png`, `after-card-compare.png`, `after-card-compare-low.png`, `after-flipped-views-high.png`, `after-flipped-views-low.png`, `after-flipped-sleeve-high.png`, `official-comparison.png` and `flipped-comparison.png`. The before shots were taken with the original recipes restored temporarily; the new recipes were restored and checksummed afterwards.
- Geometry checks on the real merged meshes at both detail levels (`check.html`, result `check.json`, all pass):
  - Bounds are centred on x and z with the base at y = 0.
  - Every normal is finite and unit length, and every triangle faces the same way as its vertex normals.
  - Containment: sampled vertices of every food material are tested with rays in eight horizontal directions and straight up. Inside the packed space, the first surface each ray meets is a tub wall or floor seen from the front, or the lid seen from behind. No sampled vertex is outside the compartments or the lid, or inside the plastic. The closest food comes to the lid is about 0.01 (a mushroom cap).
  - Decals: the corners, edge midpoints and centre of every decal and nori triangle on the onigiri and on the shrimp are cast back onto their body. None is buried; the smallest clearance is 0.0014 on high detail and 0.0004 on low. This samples triangle interiors, so it catches stripes or discs that cut under a coarse body between their vertices.
  - Exterior faces: rays from 384 directions around every closed part (onigiri, shrimp body, tail fins, mushrooms, carrot flower) meet a triangle that faces them first, so no side of a closed part is turned inward and culled. The winding check alone cannot see this, because an inward side has inward normals and inward winding together.
  - Support: each leaning piece touches what holds it up. The left lemon rests 0.0004 from the shrimp and the right lemon 0.0007 from the onigiri. The tomato touches the lettuce and the shrimp. The carrot flower rests on the tamagoyaki and leans on the lettuce cushion (gaps 0 to 0.0005). The rotated bodies (onigiri, shrimp, lettuce leaves, flower) are set down on their lowest point after the turn, and the mushroom feet sit in the lettuce.
  - The face-down card's sleeve lies 0.0033 off the lid over its whole outer face.
  - Variant values none, 0, 1, 2, 10, 11 and 12 build identical geometry at both detail levels.
- Actual table scale in a real `SushiScene` at 1600 by 900 (`scene.html`): takeout boxes and face-down cards on the own plate and on opponent plates with two and six seats, takeout boxes in the hand tray, and a 10-card hand of takeout boxes open and under the closed dome. Evidence: `before-table.png`, `after-table.png`, `before-table-6p.png`, `after-table-6p.png`, `before-table-full-hand.png`, `after-table-full-hand.png`, `before-table-covered-full-hand.png`, `after-table-covered-full-hand.png`, `table-zoom-compare.png` and `table-6p-opponent-zoom.png`. At table scale the pink tubs, the onigiri with its stripes and face, the shrimp, the carrot flower and the lemons all read, and the lid shows as a faint clear outline. The face-down cards read as closed, sleeved bentos with a sleepy face. On the far low-detail opponent plates both still read: a pink bento with colourful food, and a white box with a kraft band.
- `scripts/verify-scene-browser.js` in a task-owned page at 640 by 400: all 5 checks pass on two runs (`verify-scene.json`). A copy with the takeout box in place of nigiri and wasabi (`verify-scene-takeout-box.js`) puts a takeout box and a face-down card on the plate and a takeout box in the hand, opens the dome, keeps seat resources bounded, and runs the 2-seat and 6-seat transfers with card id reuse. It passes all 5 checks on two more runs in the same page (`verify-scene-takeout-box.json`).
- `compose-comparison.py` rebuilds the comparison sheets from the saved screenshots.
- The rules and room suites were not run. This change touches only isolated visual recipes.

## Review

Three independent Codex reviewers (gpt-6.1-sol, reasoning effort xhigh) review the uncommitted diff before commit. Each batch is fresh, and clean reviews from a failed batch are not reused.

- Batch 1 (geometry, resources and performance; card fidelity, visuals and variants; maintainability, evidence and test gaps): the maintainability reviewer returned clean. The other two found real issues. On low detail the nori stripes and the cheek discs cut under the coarse rice between their vertices, which broke the outer stripe near the apex. The stripes are now sampled 72 by 3 on both detail levels and low-detail decals keep two rings. The carrot flower's straight cut edge had inward normals, so `orient()` turned it inward and it was culled from outside. Its cross-section now runs from the back face to the front face with outward normals. The decal and exterior-face checks were added to `check.html` for these two faults. The exterior check was confirmed to flag the old flower and to pass the fixed one. All after screenshots, the comparison sheets, `check.json`, `perf.json` and the scene runs were then regenerated.
- Batch 2 (a fresh set of three reviewers with the same three angles, run on the fixed change): all three returned clean. The commit followed this batch.

## Limitations

- The card art is a small raster. The food is an interpretation of a few pixels per item: the peach piece under the carrot flower is read as a tamagoyaki, and the red piece beside the shrimp as a tomato half.
- The carrot flower reclines further back than on the card, so that it rests on the tamagoyaki and the lettuce. At the card's low viewing angle it looks shorter than on the card; from the table camera it faces the viewer.
- The lid is a single transparent shell without refraction. Its brightness comes from vertex alpha along its edges, not from a view-dependent Fresnel term.
- The food is packed more loosely than on the card in places, for example the open floor in front of the left tub's tamagoyaki seen from the top.
- The icon atlas is not regenerated here. The parent regenerates it after integration.
