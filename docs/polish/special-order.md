# Special order polish

Scope: `src/client/food-assets/special-order.ts` (exported recipe `specialOrder`), evidence in `evidence/polish/special-order/`, and this note. No shared files changed. No image files were added under `public/assets/polish/`. The cloche glaze and the rainbow bands are painted at runtime into canvas textures cached by `food-core`.

## References used

- Official card crop `public/assets/reference/special-order.png`, plus a 900 dpi re-render of the same card frame from `references/official-rules.pdf`, page 8 (index 7). It is saved as `evidence/polish/special-order/official-card-900dpi.png`, and the dish with the rainbow behind it, cropped to the harness's card panel, as `official-card-dish.png`. The card art is built from small rasters, so the re-render is sharper but holds no extra detail.
- Rules text (`references/official-rules.txt`): "SPECIAL ORDER: copies the card that special order is pointed at when played (2-6 players only)", and the card reads "copies any card you have played". `src/game/catalog.ts` has one special order card with no variants, so one model covers every card. Any variant number passed in builds the same model. A played special order that copies another card is drawn by the scene as the copied dish with a rainbow flag, so this model shows in the hand and for a special order that copies nothing.

## What the card shows

A broad cream cloche on a terracotta saucer. The cloche is a pale yellow-green cream with a glossy highlight on its crown and a bright white rolled lip at its base. Its lower walls are nearly vertical and it rounds over into full shoulders and a broad crown. The cloche is about 0.78 as wide as the saucer. On the crown sits a flat red-brown collar, darker toward the middle with a lighter outer ring, then a short dark neck and a round glossy brown knob. The saucer is a shallow terracotta dish with a raised rim whose outer edge catches a lighter orange line.

The face sits just above the middle of the cloche: two small round olive eyes, a sage green D-shaped smile between them (flat top, round bottom), a soft pink blush below and outside each eye, and a small white glint at the upper outer edge of each blush.

Behind the dish is the card's rainbow: eight equal bands, from the outside red, orange, yellow, lime, green, blue, pale mint and violet. The violet band peeks out only at the cloche's shoulders, and the knob sits in front of the mint and blue bands.

## Visual changes

Before, the model was a plain white silver cloche on an ivory plate with a coral ring at its base and a coral ball knob. It used the generic shared face with glossy black eyes, an arc smile and pink blush, set on a flat plane in front of the dome. Six round rainbow tubes stood behind it, with their cut ends hanging 0.06 above the table, and the inner tubes passed through the dome.

Now:

- **Saucer.** A surface of revolution with a recessed underside, a foot ring, a rim that runs out under the edge, round a rounded outer edge and down the inside to a flat floor. Vertex colours run from a dark underside through the terracotta rim and floor to a lighter orange line on the outer edge. The finish is low gloss, with little clearcoat and a weaker room reflection, so the floor stays terracotta instead of mirroring the room at the card's raised angle. The outer radius is 0.441.
- **Cloche.** A small rolled lip at the base, then a body profile through near-vertical lower walls to the widest point (radius 0.343 at 0.09 up) and a superellipse cap with broad shoulders, 0.39 tall in all. The profile is sampled once into a dense table of radius and height by arc length, which the cloche rows, the face and the collar all use. The base sits 0.002 below the saucer floor. Proportions were tuned against the card in the same raised view: the cloche is 0.78 as wide as the saucer, and about 1.14 times as tall as its radius.
- **Glaze.** One 1024 by 512 canvas texture (`tex:special-order-cloche`) carries the cloche: rows run along the profile and columns round the cloche, with the seam at the back. It holds a near-white lip, a slightly greener band just above it, a cream body that pales toward the crown, the soft pink blush, the white glints, and the painted eyes and smile. The colours were tuned by comparing the render with the card under the scene's lights.
- **Face.** The eyes are round olive dots 23.5 degrees either side of the front, 0.25 up. The smile is a sage green half disc 0.08 wide between them. The blush and glints sit just outside and below the eyes. On high detail the eyes and smile are also raised as low glossy inlays over their paint: each is a ring mesh laid on the cloche wall and lifted along its normal, domed in the middle and sunk below the wall at its outline, so no edge stands proud. Low detail keeps them painted only.
- **Knob and collar.** The collar follows the crown, with a rounded outer edge and its lowest ring sunk into the crown. It is darker red-brown toward the middle and has a lighter outer ring, as on the card. A short dark neck rises from it into a round brown knob (radius 0.05) that is lighter on top. All three share one vertex-coloured material.
- **Rainbow.** The card's eight bands, in the card's colours and each 0.03 wide, are nested low arches with full shoulders (half superellipses, exponent 2.8) on a thin wall (0.016 thick) that wraps round the back of the cloche. The wall stands on the saucer floor between the cloche and the rim, 0.37 from the centre, and leans gently outward as it rises (0.2 per unit of height). The inner arch rises 0.2 above the floor and the outer one 0.44. From the card's raised view the bands ring the crown and the knob sits in front of the mint and blue bands, as on the card. The violet band stays behind the cloche in that exact view (on the card it shows as a thin sliver at the shoulders); it shows at the shoulders from the higher table view and from oblique views. The feet sink 0.004 into the saucer floor. The wall is always outside the cloche, at least 0.0276 clear of it. The colours come from an 8 by 1 texture (`tex:special-order-rainbow`) with nearest filtering and no mipmaps, so each band keeps its exact colour at every distance. A little emissive keeps the bands saturated under the scene's tone mapping.

On the card the rainbow is a large flat background. A free-standing arch that size would overhang the saucer, and on the scene's tray plates its feet would hang in the air beyond the plate edge. The wrapped wall keeps the card's rainbow and its band order while every part stays on the saucer.

## Coordinate contract and footprint

The model is centred at x = z = 0 with its base at y = 0, and the face looks toward +z. Bounds (`evidence/polish/special-order/model-stats.json`):

| | Before | After |
| --- | --- | --- |
| x half-extent | ±0.462 | ±0.441 |
| z extent | ±0.44 | -0.466 (top of the leaning rainbow) to +0.441 |
| top y | 0.522 | 0.537 (knob top; rainbow top 0.462) |

On a tray plate the top sits at 0.06 + 0.92 × 0.537 = 0.554, inside the scene's 0.62 pick proxy. The rainbow's leaning top reaches 0.92 × 0.466 = 0.429 behind the centre, inside the proxy's 0.5 half-depth. The saucer's foot ring touches down between radius 0.256 and 0.284.

## Resources and performance

- Material keys carry the dish name: `special-order-cloche`, `special-order-saucer`, `special-order-wood`, `special-order-rainbow` and `special-order-face`. Texture keys are `tex:special-order-cloche` and `tex:special-order-rainbow`. No shared food-core material is used or changed. The shared `M.silver`, `M.ivory`, `M.coral` and `M.rainbow` are no longer used by this recipe, but they stay in food-core, which is outside this scope.
- `compact` merges the geometry by material into 5 draw calls on high detail and 4 on low detail (before: 12 at both levels).
- Triangles: 16.7k on high detail and 4.7k on low detail (before: 7.4k at both levels). Low detail uses fewer segments and rows, a coarser knob and rainbow, and skips the raised inlays. Every detail setting lives in one table in the recipe.
- The glaze texture is about 2.8 MB of GPU memory with mipmaps; the rainbow texture is 8 texels. Both are painted once per session, and again after `disposeFoodResources()`. Every variant and detail level shares the five materials and two textures. The cloche profile table (1201 samples, plain numbers) is built on first use and kept; it holds no GPU resources.
- `createFood` caches one template per variant value and detail level, so the recipe runs once for each pair the game asks for. Every variant value builds identical geometry, but `createFood('special-order')` and `createFood('special-order', 0)` are separate templates with their own buffers. Clones of a template share its merged geometry and materials, and nothing changes per frame. Cold rebuilds after `disposeFoodResources()`, which include painting both textures, took 10 to 13 ms on high detail and 4 to 5 ms on low detail in the final run. Earlier runs in the same session measured 7 to 47 ms and 3 to 24 ms, depending on browser load.

## Checks run

- `pnpm check` (`tsc --noEmit`): pass.
- Render harness `evidence/polish/special-order/harness.html` on a Vite dev server whose cache lives in a task temp directory. It renders only `createFood('special-order')` with the scene's hemisphere, key, rim and fill lights, the scene's room environment intensity and ACES exposure, and a shadow-receiving ground. It shows front, card angle, oblique, both sides, back, back oblique, top, low front and underside views at high and low detail. Macro views show the face straight on and at an angle, the knob from the front and the side, the saucer rim, the cloche lip, a rainbow foot and the back of the rainbow. Each view was checked for floating parts, intersecting surfaces and missing faces. Card mode renders the model beside the official crop from about 30 degrees up (direction elevation 0.58), with a 30 degree lens at 1.45 times the model's bounding diagonal, aimed at 0.42 of its height. Those are the harness defaults, so `harness.html?mode=card&detail=high` (or `detail=low`) reproduces the saved card comparisons. The before images were rendered from the HEAD recipe with the same harness and the same views. Evidence: `before-views-high.png`, `before-views-low.png`, `before-macros-high.png`, `before-macros-low.png`, `before-card-compare.png`, `after-views-high.png`, `after-views-low.png`, `after-macros-high.png`, `after-macros-low.png`, `after-card-compare.png`, `after-card-compare-low.png` and `official-comparison.png`.
- Geometry checks on the real merged meshes at both detail levels (`check.html`, result `check.json`). They cast rays against the real cloche and saucer meshes.
  - Inlays (high detail): every outline vertex of the eyes and smile lies 0.0005 to 0.0008 inside the faceted cloche, and their middles stand 0.0041 to 0.0053 out from it.
  - Rainbow: every vertex above the floor is 0.0276 or more clear of the cloche at both levels. Every foot vertex is 0.004 below the saucer's top surface and 0.0045 to 0.0066 above its underside, so the feet are buried in the saucer and never show below it.
  - Cloche base: the lip's bottom ring is 0.0015 to 0.002 below the saucer floor at both levels.
  - Collar: its lowest ring is 0.002 (high) and 0.0017 (low) below the crown at every angle, so it meets the cloche without a gap.
  - Variants: variant values none, 0, 1, 2 and 7 build identical geometry at both detail levels. Clones share geometry and materials, and no position is NaN.
  - The cloche profile was also checked outside the browser: its radius never goes below zero and its height rises the whole way up, so the height lookups used by the face and collar are unique.
- Actual table scale in a real `SushiScene` at 1600 by 900 (`scene.html`): special order in the hand tray and on the own plate, with two and six seats. Evidence: `before-table.png`, `after-table.png`, `table-zoom-compare.png`, `before-table-6p.png`, `after-table-6p.png` and `table-6p-opponent-zoom.png`. At table scale the cream cloche, the brown knob and collar, the terracotta saucer, the olive eyes, the green smile, the blush and the rainbow all read. The low-detail special orders on the far opponent boards still read as the cream cloche framed by the rainbow. Opponent trays are under their domes in this setup.
- `scripts/verify-scene-browser.js` in the task-owned page at 640 by 400, and a copy with special order in place of nigiri (`verify-scene-special-order.js`). Results are in `verify-scene.json` and `verify-scene-special-order.json`. Both passed all 5 checks, with a constant geometry count in every match (222 and 227).
- `compose-comparison.py` rebuilds the comparison sheets from the saved screenshots.
- The rules and room suites were not run. This change touches only an isolated visual recipe.

## Review

Three independent Codex reviewers (gpt-6.1-sol, reasoning effort xhigh) review the uncommitted diff before commit. Each batch is fresh, and clean reviews from a failed batch are not reused.

- Batch 1 (geometry, resources and performance; card fidelity and visuals; maintainability, docs and tests) did not pass. Two reviewers found the same real issue: in the card view the whole violet band arched above the knob, with an empty gap behind it, and the doc claimed otherwise. The rainbow arches were lowered and given full shoulders, so the knob now sits in front of the mint and blue bands as on the card. All evidence was regenerated and the doc was corrected, with the hidden violet sliver at the exact card angle recorded as a limitation.
- Batch 2 (same three angles) did not pass. One reviewer found that the doc's card-mode lens did not match the harness defaults, so the saved card comparisons could not be reproduced from the documented settings. The harness card-mode defaults are now the exact settings used, and a render from the default URL was checked pixel-identical to `after-card-compare.png`.
- Batch 3 (same three angles): all three returned clean. The commit followed this batch.

## Limitations

- The card art is a small raster. The cloche's exact profile, the collar's rings and the face's sizes are read from a few pixels and tuned side by side with the card.
- The card's cloche looks faintly translucent, with a lighter inner glow round the face. Here it is an opaque glaze, and its soft shading comes from the scene's lights.
- The card's rainbow is a large flat background. Here it is a compact wall wrapped round the back of the cloche, so from the sides it reads as a curved band rather than a flat arc.
- The rainbow's leaning top reaches 0.025 further back than the saucer. It stays inside the scene's pick proxy.
- From the card's exact viewing angle the violet band is hidden behind the cloche, where the card shows a thin violet sliver at the shoulders. Lowering the bands to put the knob in front of the mint and blue bands, as on the card, hides the sliver at that angle; violet shows from the higher table view and oblique views.
- `check.html` mirrors a few recipe facts (the saucer floor height, the inlay tessellation and the number of raised features) to split the merged meshes. If those change in the recipe, the check must change with them.
- The menu icon atlas is not regenerated here. The parent regenerates it after integration.
