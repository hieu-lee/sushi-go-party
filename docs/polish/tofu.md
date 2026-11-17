# Tofu polish

Scope: `src/client/food-assets/tofu.ts` (exported recipe `tofu`), evidence in `evidence/polish/tofu/`, and this note. No shared files changed. No textures were added under `public/assets/polish/`. The only texture is a small procedural canvas for the soft blush.

## References used

- Official card crop `public/assets/reference/tofu.png`, plus a 900 dpi re-render of the same card frame from `references/official-rules.pdf`, page 6 (index 5). It is saved as `evidence/polish/tofu/official-card-900dpi.png`. The art area is cropped to `official-card-art.png`, and the dish alone to `official-card-dish.png`. The card is built from small rasters, so the re-render is sharper but holds no extra detail.
- Rules text (`references/official-rules.txt`): "TOFU x1 = 2, x2 = 6, x3+ = 0". `src/game/catalog.ts` has no tofu variants, so one model covers every card. Any variant number passed in builds the same model.

## What the card shows

A wide block of cream tofu with softly rounded edges sits in the well of a red lacquer tray. The tray has a bright red lip and a darker red floor. Red soy sauce pools over most of the top and leaves a cream margin at the back and the sides. At the front it reaches the edge in two lobes, and the left lobe runs a little over the edge. A heap of curled pink bonito flakes rises from the middle, and a cluster of small bright green scallion cubes sits on its crown. The front face glows pink toward the bottom. It has two round dark brown eyes, a wide shallow smile with a red-orange tongue poking out, pink cheeks with three dark red hatch marks each, and a small white shine dot above the outer side of each cheek.

## Visual changes

Before, a near cube of plain white tofu stood on a small square dish with a black soy pool around it. It had closed "calm" eyes, a few scallion rings and a lump of salmon on top. There was no sauce on the tofu, no bonito and no tongue.

Now:

- **Block.** A wide block (0.58 by 0.31 by 0.46) with every edge rounded at radius 0.042. It is built from a box lattice whose edge bands are spaced evenly in angle and then pushed onto the rounded box, so the rounding is smooth and the faces stay flat. The normals are analytic. Vertex colours give the card's warm cream, a brighter top, a pink glow across the lower face, and a faint red reflection from the tray near the base. The block is sunk 0.012 into the tray floor, so its bottom edge meets the tray cleanly.
- **Tray.** Rounded-rectangle rings are swept along a profile: a foot, a flared outer wall, a rounded lip, an inner wall and a well floor. The glossy lip and outer wall use one lacquer material, and the well uses a satin red material. With one glossy material, the floor reflected the room as pale pink at the scene's viewing angles. The card shows it dark red. The foot corners have extra rounding, so the base stays where the small plates' floor is still below the dish base.
- **Soy sauce.** The pool and the two drips are closed outlines in "unrolled" block coordinates. One coordinate runs across the top, over the rounded front edge and down the front face. Each outline is filled with rings toward its centroid and lifted along the surface normal: 0.0057 at the centre, falling to 0.0007 at a rounded meniscus. The left drip runs over the front edge and 0.006 down the face, and the right one stops on the rounded edge. Inside the pool each drip stays below the pool surface and rises only where the pool thins, so the surfaces never fight.
- **Bonito flakes.** A lumpy core mound, streaked dark in the folds and pink on the ridges, is covered by 130 curled, twisted and slightly cupped shavings in five pinks with lighter edges. The shavings lie in a ring from 45 % of the mound's radius to just past its edge. A few stand up as wisps. Each shaving is laid along the mound and then raised or lowered until its lowest point rests 0.0012 above what lies beneath: the mound, the soy pool or the bare tofu. The mound's lumps only push outward, so the analytic mound used for resting never sits above the real one. All shavings are one geometry.
- **Scallion.** 40 small rounded cubes in three greens sit on the crown of the mound, as on the card. Each cube sits on the mound's tangent plane with a quarter of its height sunk in.
- **Face.** All features are decals on the flat front face, measured from the card and scaled up 12 % so they read at table scale: glossy domed eyes, a tube smile with rounded ends, a bevelled U-shaped tongue tipped slightly out of the face with a centre groove, a soft gradient blush on each cheek with three hatch marks, and a white shine dot. The shine dots use an unlit, non-tone-mapped white, so they stay white against the cream face.

## Coordinate contract and footprint

The model is centred at x = z = 0 with its base at y = 0, and the face looks toward +z. Bounds (`evidence/polish/tofu/model-stats.json`):

| | Before | After |
| --- | --- | --- |
| x half-extent | ±0.332 | ±0.403 |
| z half-extent | ±0.332 | ±0.343 |
| top y | 0.488 | 0.443 (high), 0.449 (low) |

The tray is wider than before, like the card's tray. Its corners reach a radius of about 0.5 at the lip and 0.38 at the foot. On the hand-tray plates (dish scale 0.92 on a plate of radius 0.54), the foot stays inside the part of the plate floor that lies below the dish base, and the lip clears the plate's sloped rim. The model is lower than before and stays inside the scene's pick proxy.

## Resources and performance

- Material keys carry the dish name: `tofu-block`, `tofu-tray`, `tofu-tray-well`, `tofu-soy`, `tofu-bonito`, `tofu-scallion`, `tofu-eye`, `tofu-line`, `tofu-tongue`, `tofu-blush` and `tofu-shine`. The texture key is `tex:tofu-blush`. No shared food-core material is used or changed.
- `compact` merges the geometry by material into 11 draw calls at both detail levels (before: 7).
- Triangles: 18.3k on high detail (before: 3.1k) and 5.4k on low detail (before: 3.1k). Opponent plates use low detail. Low detail keeps every other bonito flake and scallion cube from the same seeded layout, a little larger. It also uses coarser rings and lattices, and skips the hatch marks and the tongue groove.
- The layout uses its own seeded generator, so every variant value and both detail levels share one layout. A small polar table of the pool outline, used to find the soy height under the toppings, is built on first use and kept. It holds plain numbers, not GPU resources.
- The recipe runs once per detail level. Clones share the merged geometry and materials, and no resource changes per frame. Warm rebuilds after `disposeFoodResources()` took 45 to 74 ms on high detail and 11 to 17 ms on low detail, after one slower first sample. In the same page on the same loaded host, tempura took 46 to 58 ms and 17 to 27 ms, and nigiri took 18 to 28 ms and 9 to 15 ms (`model-stats.json`). Tofu costs about the same as tempura.

## Checks run

- `pnpm check` (`tsc --noEmit`): pass.
- Render harness `evidence/polish/tofu/harness.html` on the Vite dev server. It renders only `createFood('tofu')` with the scene's hemisphere, key, rim and fill lights, the scene's room environment intensity and ACES exposure, and a shadow-receiving ground. It shows front, card angle, oblique, both sides, back, back oblique, top, low front and underside views at high and low detail. It also has close-ups of the face, the face at an angle, the toppings from above and from the side, both drips, a tray corner and the back of the pool. Each view was checked for floating parts, intersecting surfaces and missing faces. A card mode renders the card angle beside the official art. Evidence: `before-views-high.png`, `before-views-low.png`, `before-macros-high.png`, `before-card-compare.png`, `after-views-high.png`, `after-views-low.png`, `after-macros-high.png`, `after-macros-low.png`, `after-card-compare.png`, `after-card-compare-low.png` and `official-comparison.png`.
- Geometry checks on the real merged meshes at both detail levels (`check.html`, result `check.json`). They raycast straight down under every vertex.
  - Bonito shavings: none lies inside the tofu or the soy, and the smallest clearance is 0.0012. None floats: every shaving's lowest point is within 0.004 of the mound, soy or tofu beneath it (largest gap 0.0013 on high detail, 0.0039 on low detail). Shavings may dip up to 0.014 into the lumpy mound, which reads as flakes tucked into the pile.
  - Scallion cubes: none lies inside the tofu or the soy, and every cube touches or sinks into the mound.
  - Soy pool and drips: every vertex lies at least 0.0007 outside the tofu, measured toward the block's surface.
  - Face decals: every vertex of the eyes, smile, tongue, blush, hatch marks and shine dots lies on the flat part of the front face, and the flat decals lie in front of it.
  - Variants: variant values none, 0, 1, 2 and 7 build identical geometry and bounds at both detail levels. Clones share geometry and materials, and no position is NaN.
- Actual table scale in a real `SushiScene` at 1600 by 900 (`scene.html`): tofu in the hand tray, on the own plate and on opponent plates, with two and six seats. Evidence: `before-table.png`, `after-table.png`, `table-zoom-compare.png`, `before-table-6p.png`, `after-table-6p.png` and `table-6p-opponent-zoom.png`. At table scale the red tray, the cream block, the red pool, the pink and green heap and the face with its tongue all read. On the far low-detail opponent plates the dish still reads as tofu with red sauce and a face.
- `scripts/verify-scene-browser.js` in the task-owned page at 640 by 400: all 5 checks pass (`verify-scene.json`). The same script with tofu in place of nigiri also passes all checks (`verify-scene-tofu.js`, result `verify-scene-tofu.json`). That run puts tofu on the plate and in the hand, opens the dome, keeps seat resources bounded (239 geometries in every match), and runs the 2-seat and 6-seat transfers with card id reuse.
- `compose-comparison.py` rebuilds the comparison sheets from the saved screenshots.
- The rules and room suites were not run. This change touches only an isolated visual recipe.

## Review

Three independent Codex reviewers (gpt-6.1-sol, reasoning effort xhigh) review the uncommitted diff before commit. Each batch is fresh, and clean reviews from a failed batch are not reused.

- Batch 1 (geometry correctness and edge cases, card fidelity and visual quality, resources, performance and maintainability): all three returned clean. The commit followed this batch.

## Limitations

- The card art is a small raster (about 100 by 135 points in the rules PDF). Small details, such as the number of hatch marks and the exact drip shapes, are interpreted from a few pixels.
- The card's soy is a bright red, which this model follows rather than real dark soy.
- The menu icon atlas is not regenerated here. The parent regenerates it after integration.
