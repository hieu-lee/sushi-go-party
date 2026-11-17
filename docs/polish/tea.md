# Tea polish

Scope: `src/client/food-assets/tea.ts` (exported recipe `tea`), evidence in `evidence/polish/tea/`, and this note. No shared files changed. No image files were added under `public/assets/polish/`. The glaze is painted at runtime into a canvas texture cached by `food-core`.

## References used

- Official card crop `public/assets/reference/tea.png`, plus a 900 dpi re-render of the same card frame from `references/official-rules.pdf`, page 8 (index 7). It is saved as `evidence/polish/tea/official-card-900dpi.png`, and the cup alone, cropped to the harness's card panel aspect, as `official-card-dish.png`. The card art is built from small rasters (about 130 by 73 pixels per tile), so the re-render is sharper but holds no extra detail.
- Rules text (`references/official-rules.txt`): "TEA 1 per card in your biggest set of a single color at the end of a round". `src/game/catalog.ts` has one tea card with no variants, so one model covers every card. Any variant number passed in builds the same model.

## What the card shows

A tall Japanese yunomi teacup, slightly taller than it is wide, with near-straight, gently barrelled sides. It has a thick cream lip with a bright outer and inner edge, and it is filled almost to the top with vivid lime green tea. The inside of the wall between the lip and the tea is near-black. The glaze is pale cream-mint round the face, turns jade just below the tongue, then deep teal-green with darker reed-like streaks, and ends in a near-black band and a dark green foot ring. A column of small lighter green dots runs down the left side.

The face is cheeky. The viewer's left eye is a round dark maroon dot, and the right eye is a dark "<" wink. A light pink blush sits outside each eye, and below it a darker mauve cheek patch carries three short dark hatch marks. The mouth is a smirk that is flat on the left and rises on the right, with a red tongue poking out from under it. The tongue has a dark centre line.

## Visual changes

Before, the model was a plain flared cup in a pale celadon gradient with an emerald ring round the rim and pale yellow liquid. It used the generic shared wink face with a glossy open eye, an arc wink, a small smile and pink blush. That face sat on a flat plane in front of the curved wall, so from the side the eyes stood off the cup.

Now:

- **Cup.** A surface of revolution built from runs of profile points: a recessed underside, a foot ring, a heel that turns out into a gently barrelled wall (widest about 0.2 up), a broad flat lip with a rounded outer and inner edge, and an inner wall that runs down into the tea. Normals follow the profile inside each run, and runs meet at hard edges. The cup is 0.515 tall with a maximum radius of 0.2388. The face and silhouette were overlaid on the card at the card's viewing angle (about 31 degrees from above) and line up closely.
- **Glaze.** One 1024 by 512 canvas texture (`tex:tea-cup`) carries the whole glaze, painted once from fixed seeded data. Rows run along the profile and columns round the cup, with the seam at the back. It holds the card's colour bands, soft dark clouds along the top of the near-black band, mottled green, thin darker reeds rising through the green, a fine speckle, a lighter spot under each glaze dot, the mauve cheek patches and pink blush, and the hatch marks. The painted hatch marks are a quarter narrower than their raised strokes, so on high detail the strokes hide them, and on low detail, which skips the strokes, the cheeks keep their stripes. A 4 by 256 finish texture (`tex:tea-cup-finish`) gives the cup its clearcoat and roughness by row. The near-black foot and the inside are rougher with little clearcoat, so they stay dark instead of mirroring the room at grazing angles. The colours were tuned by sampling the render next to the card in the same panel.
- **Tea.** A disc of rings at 0.054 below the rim, with a slight meniscus that rises 0.003 at the wall. Its edge is a polygon, so its vertices sit far enough out that even the middle of each edge chord reaches radius 0.2072. That is just past the inner wall at the top of the meniscus (0.2065), so the tea meets the wall without a gap at either detail level, and it stays well inside the outer wall (0.233). The colour is a saturated lime in the middle that darkens toward the wall. The material has low specular and clearcoat, so the top light and the room reflection do not wash it out to pale green.
- **Face.** On high detail every feature is raised and laid on the wall; low detail keeps the hatch marks painted only. Lines (the wink arms, the mouth, the hatch marks and the tongue's centre line) are tubes with an elliptical cross-section and round ends. Each vertex is placed on the curved wall and lifted along its normal, and the side edges of each line sink below the wall. The open eye and the tongue are domed beads whose outline sinks into the wall. The tongue is squarer at the top, where it tucks under the mouth, and round at the bottom. The mouth and the tongue's centre line ride over the tongue's surface. The ink is a glossy dark maroon and the tongue a bright red-orange. Feature positions were measured from the card and mapped onto the wall for the card's raised view. Because the card draws the face from above, the wink's lower arm drops further than its upper arm rises, so it reads as a symmetric "<" from the card and table views.
- **Glaze dots.** Eight raised beads run in one column down the viewer's left side, 60 degrees from the front, as on the card. The right side stays plain, as on the card. The beads share the cup material and take the texture under them, so they show the lighter green spot painted there.

## Coordinate contract and footprint

The model is centred at x = z = 0 with its base at y = 0, and the face looks toward +z. Bounds (`evidence/polish/tea/model-stats.json`):

| | Before | After |
| --- | --- | --- |
| x half-extent | ±0.246 | ±0.2388 |
| z extent | ±0.246 | -0.2388 to +0.2443 (the tongue) |
| top y | 0.490 | 0.515 |

The cup is a little narrower and 0.025 taller than before. On a plate the top sits at 0.06 + 0.92 × 0.515 = 0.534, inside the scene's 0.62 pick proxy. The foot ring touches down between radius 0.17 and 0.188.

The scene also uses `createFood('tea')` as table decor: a high-detail cup by the own place (scale 0.62) and a low-detail cup at every seat (scale 0.5). Both now show the card cup.

## Resources and performance

- Material keys carry the dish name: `tea-cup`, `tea-brew`, `tea-ink` and `tea-tongue`. Texture keys are `tex:tea-cup` and `tex:tea-cup-finish`. No shared food-core material is used or changed. The shared `M.teaGlaze` and `M.teaLiquid` are no longer used by this recipe, but they stay in food-core, which is outside this scope.
- `compact` merges the geometry by material into 4 draw calls at both detail levels (before: 6).
- Triangles: 19.0k on high detail and 3.7k on low detail (before: 2.2k at both levels). Low detail uses fewer segments and rows and fewer tube and bead vertices. It skips the raised hatch strokes and dot beads, but the hatch marks, dots and cheek patches stay painted in the glaze. Every detail setting lives in one table in the recipe.
- The glaze texture is about 2.8 MB of GPU memory with mipmaps. It is painted once per session, and again after `disposeFoodResources()`. Every variant and detail level shares the four materials and two textures. A wall radius table (401 heights and radii, plain numbers) is built on first use and kept; it holds no GPU resources.
- `createFood` caches one template per variant value and detail level, so the recipe runs once for each pair the game asks for. The layout is fixed data, so every variant value builds identical geometry, but `createFood('tea')` and `createFood('tea', 0)` are separate templates with their own buffers. Tea has no variants, so the scene asks only for the no-variant model. Clones of a template share its merged geometry and materials, and nothing changes per frame. Cold rebuilds after `disposeFoodResources()`, which include repainting the texture, took 18 to 23 ms on high detail and 8 to 20 ms on low detail in the final run. Earlier runs in the same session measured 11 to 37 ms and 6 to 32 ms. The old model took 3 to 15 ms and 3 to 4 ms.

## Checks run

- `pnpm check` (`tsc --noEmit`): pass.
- Render harness `evidence/polish/tea/harness.html` on the Vite dev server. It renders only `createFood('tea')` with the scene's hemisphere, key, rim and fill lights, the scene's room environment intensity and ACES exposure, and a shadow-receiving ground. It shows front, card angle, oblique, both sides, back, back oblique, top, low front and underside views at high and low detail. Macro views show the face straight on and at an angle, the tea from above and from low, the left side with its dot column and the plain right side, the lower glaze and the foot. Each view was checked for floating parts, intersecting surfaces and missing faces. Card mode renders the model with a long lens from about 31 degrees up, beside the official crop on the card's maroon. Evidence: `before-views-high.png`, `before-views-low.png`, `before-macros-high.png`, `before-macros-low.png`, `before-card-compare.png`, `after-views-high.png`, `after-views-low.png`, `after-macros-high.png`, `after-macros-low.png`, `after-card-compare.png`, `after-card-compare-low.png` and `official-comparison.png`.
- Geometry checks on the real merged meshes at both detail levels (`check.html`, result `check.json`). They cast rays against the real cup and tongue meshes.
  - Lines: for every cross-section ring, both side edges lie inside the outermost surface under them (the wall, or the tongue near the mouth): 0.0002 to 0.0006 inside on high detail and 0.0005 to 0.0013 on low detail. No edge stands proud. The line tops stand up to 0.0033 (high) and 0.0036 (low) clear of the surface.
  - Beads: the outlines of the open eye, the tongue and all 8 glaze dots lie 0.0005 to 0.0006 (high) and 0.0006 to 0.0013 (low) inside the wall. Their centres stand 0.0056 (eye), 0.0086 (tongue) and 0.0032 (dots) out from it.
  - The low-detail cup has coarser facets that cut further inside the true wall, so low detail sinks feature edges by 0.0013 instead of 0.0006. Without that, edges could stand slightly proud between facets.
  - Tea: every edge vertex and every edge chord midpoint is tested against the real wall at its own height (0.464) and angle. All of them reach past the inner wall, by 0.0007 to 0.0009 on high detail and 0.0009 to 0.0023 on low detail, and stay 0.024 to 0.026 inside the outer wall. The surface runs from 0.461 to 0.464 at the meniscus.
  - Variants: variant values none, 0, 1, 2 and 7 build identical geometry at both detail levels. Clones share geometry and materials, and no position is NaN.
- Actual table scale in a real `SushiScene` at 1600 by 900 (`scene.html`): tea in the hand tray and on the own plate, with two and six seats, plus the decor cups. Evidence: `before-table.png`, `after-table.png`, `table-zoom-compare.png`, `before-table-6p.png`, `after-table-6p.png` and `table-6p-seat-cups-zoom.png`. At table scale the cream lip, the lime tea, the pale-to-green-to-black glaze, the eye, the wink, the red tongue and the blush all read. The far low-detail seat cups still read as the green card cup with a face. Opponent plates are under their domes in this setup.
- `scripts/verify-scene-browser.js` in the task-owned page at 640 by 400, and a copy with tea in place of nigiri (`verify-scene-tea.js`). Results are in `verify-scene.json` and `verify-scene-tea.json`. Both passed all 5 checks, with 222 geometries in every match. The stock script also exercises this recipe, because the scene builds the decor and seat cups from it.
- `compose-comparison.py` rebuilds the comparison sheets from the saved screenshots.
- The rules and room suites were not run. This change touches only an isolated visual recipe.

## Review

Three independent Codex reviewers (gpt-6.1-sol, reasoning effort xhigh) review the uncommitted diff before commit. Each batch is fresh, and clean reviews from a failed batch are not reused.

- Batch 1 (geometry, resources and performance; card fidelity and visuals; maintainability, types and tests) did not pass. It found four real issues, all fixed. The glaze dots had a mirrored right-side column that is not on the card; there is now one left column. Low detail dropped the cheek hatch marks; they are now also painted in the glaze. The low-detail tea polygon's chord midpoints fell just inside the inner wall at the meniscus; the edge now clears the wall everywhere, and `check.html` tests every edge vertex and chord midpoint. This note overstated template sharing across variants; the caching wording was corrected. All evidence was re-rendered and the checks were rerun.
- Batch 2 (geometry, resources and tests; card fidelity and visuals; maintainability and docs): all three returned clean. The commit followed this batch.

## Limitations

- The card art is a small raster. Small details, such as the number of glaze dots, the hatch spacing and the reed pattern in the green, are interpreted from a few pixels. The reed pattern is a soft painted interpretation rather than a copy.
- The card draws the face from above. Positions are mapped for that raised view, so from a straight front view the wink's lower arm is longer than its upper arm.
- The card's tea has bright highlight crescents at the inner edge. Here the highlights come from the scene's lights and room reflection, so they are softer.
- `check.html` mirrors a few recipe facts (tube and bead tessellation, dot count, the tea's edge segments) to split the merged meshes. If those change in the recipe, the check must change with them.
- The menu icon atlas is not regenerated here. The parent regenerates it after integration.
