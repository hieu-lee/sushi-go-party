# Pudding polish

Scope: `src/client/food-assets/pudding.ts` (exported recipe `pudding`), evidence in `evidence/polish/pudding/`, and this note. No shared files changed. No image files were added under `public/assets/polish/`. The only texture, the cheek blush, is painted at runtime into a small canvas texture cached by `food-core`.

## References used

- Official card crop `public/assets/reference/pudding.png`, plus a 900 dpi re-render of the same card frame from `references/official-rules.pdf`, page 9 (index 8). It is saved as `evidence/polish/pudding/official-card-900dpi.png`, and the dish alone, cropped to the harness's card panel, as `official-card-dish.png`. The card art is a 194 by 290 raster inside the PDF, so the re-render is sharper but holds no extra detail.
- Rules text (`references/official-rules.txt`): pudding is a dessert scored at game end ("most pudding +6, fewest -6, no penalty in a 2 player game"). `src/game/catalog.ts` has one pudding card face with no variants (15 copies), so one model covers every card. Any variant number passed in builds the same model.

## What the card shows

A soft custard flan on a glossy red plate, seen from about 30 degrees up. The custard is a warm butter yellow, deeper amber near the plate, and it slumps out into a wobbly foot that bulges a little past its sides. A thick glossy caramel cap covers the top and runs down the sides in uneven lobes, with one long drip on the right. The caramel is a milk-chocolate brown, darker on the top and lighter where it thins at the edge. A large red strawberry with pale seeds rests on top, tilted so its tip points down to the left and its spiky green calyx stands up and to the right.

The face sits on the custard below the caramel. Two small dark eyes are set wide apart, near the custard's sides, with short brows that tilt up toward the middle of the face, giving a sheepish look. A wide, thin, gently curved smile sits between them, a little below eye level. Under each eye is a pink blush with three short dark dashes and a small white glint at its outer upper edge. The plate is a bright red with a broad rim, a lighter line along its outer edge, and a darker red well round the custard.

## Visual changes

Before, the model was a pale cream frustum on a flat coral plate, with a sleepy generic face, a white whipped-cream swirl that is not on the card, and a small strawberry standing on the swirl. The caramel lathe was wound inward, so it rendered as a thin dark line and the top looked bare. The strawberry's seeds and a flat green leaf plane floated off its surface.

Now:

- **Plate.** A surface of revolution with a recessed underside on a foot ring, a rounded outer edge, a broad raised rim and a shallow well with a flat floor at 0.022. Vertex colours run from a dark underside through a deep red rim, with a lighter red line on the outer edge, to a darker red well. A low clearcoat and weak room reflection keep it a deep card red under the scene's lights. The outer radius is 0.441 and the base sits at y = 0.
- **Custard.** A profile through a slumped foot (widest, 0.328, just above the plate), gently tapering sides and a rounded shoulder to a flat top at 0.34. Radial lobes, strongest at the foot and fading upward, make it look soft rather than turned. Vertex colours run from deep amber at the plate to warm butter yellow at the top. A slightly glossy finish with a warm emissive lift stands in for the custard's glow. The bottom sits just under the plate floor.
- **Caramel.** A shell over the custard, offset along the custard's normal by 0.0095 on the sides and 0.012 on the cap. Its lower edge follows ten drip lobes of different widths and depths, plus a small ripple, so it runs down unevenly as on the card, with the long drip on the right. The edge is a rounded bead that dives 0.0025 under the custard, so there is no gap or raw edge. The colour lightens toward the edge and darkens on the cap, and a strong clearcoat gives the card's glossy highlights. The drips keep clear of the face. The caramel's rows are spaced by arc length (at most 0.014 apart on high detail and 0.03 on low), so the shell's chords over the rounded shoulder stay well inside its thickness and the custard never shows through.
- **Face.** Each feature is a patch laid on the custard in tangent coordinates and lifted along its normal. The eyes are glossy dark brown domes 37 degrees either side of the front, 0.15 up. The brows are domed strokes with round caps above the eyes, tilted 14 degrees up toward the middle. The smile is a wide domed stroke a little below the eyes. Raised features sink 0.0008 under the custard at their outlines, so no edge stands proud. Each cheek is a conforming patch 0.0018 off the custard with a cached canvas texture (`tex:pudding-blush`): a soft pink oval, three dark dashes, and a white glint at the outer upper edge. The left cheek mirrors the texture so both glints sit on the outer side.
- **Strawberry.** A berry built along its own axis from a profile with round shoulders and a small dimple at the calyx, with gentle three-fold lobes. It is tilted about 40 degrees toward +x, so its tip points down to the left and its calyx faces up and to the right, as on the card. The recipe measures the tilted berry's lowest point and sets it 0.006 into the caramel cap, so it rests there and never floats. High detail adds 78 pale seeds in staggered rings, each a small oval aligned along the berry and half sunk into it. Seven pointed sepals lie on the berry's shoulders, following its real surface (lobes included) and curling up at their tips, with a short green stem in the middle.

## Coordinate contract and footprint

The model is centred at x = z = 0 with its base at y = 0, and the face looks toward +z. Bounds (`evidence/polish/pudding/model-stats.json`):

| | Before | After |
| --- | --- | --- |
| x and z half-extent | ±0.43 | ±0.441 (plate rim) |
| top y | 0.617 | 0.583 high, 0.58 low (calyx tips; caramel cap 0.352) |

On a tray plate the top sits at 0.06 + 0.92 × 0.583 = 0.596, inside the scene's 0.62 pick proxy. The plate rim reaches 0.92 × 0.441 = 0.406 from the centre, inside the proxy's 0.5 half-depth and inside the scene's small tray plate.

## Resources and performance

- Material keys carry the dish name: `pudding-plate`, `pudding-custard`, `pudding-caramel`, `pudding-strawberry`, `pudding-seed`, `pudding-calyx`, `pudding-face-ink` and `pudding-blush`. The texture key is `tex:pudding-blush`. No shared food-core material is used or changed. The shared `M.custard`, `M.caramel`, `M.cream`, `M.strawberry`, `M.seed`, `M.crown` and `M.coral` are no longer used by this recipe, but they stay in food-core, which is outside this scope.
- `compact` merges the geometry by material into 8 draw calls on high detail and 7 on low detail, which has no seeds (before: 9 at both levels).
- Triangles: 21.0k on high detail and 6.1k on low detail (before: 4.4k at both levels). Low detail uses fewer segments and rows everywhere, no seeds, and coarser face patches. Every detail setting lives in one table in the recipe.
- The blush texture is 128 by 96, painted once per session and again after `disposeFoodResources()`. Every variant and detail level shares the eight materials and the texture. The custard and berry profile tables (plain numbers) are built on first use and kept; they hold no GPU resources. Within one build, the plate and custard rows are sampled once per row, not once per vertex.
- `createFood` caches one template per variant value and detail level, so the recipe runs once for each pair the game asks for. Every variant value builds identical geometry, but `createFood('pudding')` and `createFood('pudding', 0)` are separate templates with their own buffers. Clones of a template share its merged geometry and materials, and nothing changes per frame.
- Cold builds after `disposeFoodResources()` took 33 to 40 ms on high detail (64 ms for the first, with JIT warm-up) and 11 to 12 ms on low detail in the final run. Timings in this browser varied a lot between runs; in a warm loop the recipe itself took 24 to 42 ms and `compact` 10 to 19 ms on high detail. Before, the model built in 6 to 7 ms. The cost is paid once per detail level per session.

## Checks run

- `pnpm check` (`tsc --noEmit`): pass.
- Render harness `evidence/polish/pudding/harness.html` on a Vite dev server whose config and cache live in a task temp directory. It renders only `createFood('pudding')` with the scene's hemisphere, key, rim and fill lights, the scene's room environment intensity and ACES exposure, and a shadow-receiving ground. It shows front, card angle, oblique, both sides, back, back oblique, top, low front and underside views at high and low detail. Macro views show the face straight on and at an angle, one eye with its brow and blush, the strawberry, the calyx, a caramel drip, the custard foot on the plate, and the cap from behind. Each view was checked for floating parts, intersecting surfaces and missing faces. Card mode renders the model beside the official crop from about 30 degrees up (direction elevation 0.58), with a 30 degree lens at 1.2 times the model's bounding diagonal, aimed at 0.44 of its height. Those are the harness defaults, so `harness.html?mode=card&detail=high` (or `detail=low`) reproduces the saved card comparisons. The before images were rendered from the HEAD recipe with the same harness and the same views. Evidence: `before-views-high.png`, `before-views-low.png`, `before-macros-high.png`, `before-macros-low.png`, `before-card-compare.png`, `after-views-high.png`, `after-views-low.png`, `after-macros-high.png`, `after-macros-low.png`, `after-card-compare.png`, `after-card-compare-low.png` and `official-comparison.png`.
- Geometry checks on the real merged meshes at both detail levels (`check.html`, result `check.json`, all pass). They cast rays against the real meshes.
  - Caramel edge: in every column (72 high, 48 low) the caramel's lowest vertex is 0.0023 to 0.0027 inside the custard.
  - Caramel cover: every custard vertex more than 0.02 above its column's caramel edge lies under the caramel, with 0.0093 to 0.012 of caramel above it on high detail and 0.0076 to 0.012 on low. No custard vertex shows through.
  - Face: ink features stand up to 0.0052 (high) and 0.0053 (low) out of the custard and sink up to 0.0009 and 0.0012 into it at their outlines. Every blush vertex is 0.001 to 0.0024 off the custard. The caramel edge stays at least 0.028 above every face vertex in the same column.
  - Strawberry: its lowest point is 0.0058 into the caramel cap, so it rests in it without floating or sinking through.
  - Calyx: no sepal vertex is inside the berry. Only the bottom ring of the stem (20 vertices, within 12 mm of the calyx middle) sinks into the berry, by at most 0.0028, as intended.
  - Seeds: all 78 seeds (high) cross the berry's surface, standing 0.0026 to 0.0037 out and sinking 0.0004 to 0.0013 in.
  - Base: the plate floor is at 0.022, the custard's bottom is below it (inside the plate), and the model's lowest point is exactly y = 0.
  - Variants: variant values none, 0, 1, 2 and 7 build identical geometry at both detail levels. Clones share geometry and materials, and no position is NaN.
- Actual table scale in a real `SushiScene` at 1600 by 900 (`scene.html`): pudding in the hand tray and on the own plate, with two and six seats. Evidence: `before-table.png`, `after-table.png`, `table-zoom-compare.png`, `before-table-6p.png`, `after-table-6p.png` and `table-6p-opponent-zoom.png`. At table scale the yellow custard, the brown caramel and its drips, the red strawberry with its green calyx, the red plate, the eyes, brows, smile and blush all read. The low-detail puddings on the far opponent boards still read as a yellow flan under caramel with a red berry on top.
- `scripts/verify-scene-browser.js` in the task-owned page at 640 by 400, and a copy with pudding in place of nigiri (`verify-scene-pudding.js`). Results are in `verify-scene.json` and `verify-scene-pudding.json`. Both passed all 5 checks, with a constant geometry count in every match (219 and 223).
- `compose-comparison.py` rebuilds the comparison sheets from the saved screenshots.
- The rules and room suites were not run. This change touches only an isolated visual recipe.

## Review

Three independent Codex reviewers (gpt-6.1-sol, reasoning effort xhigh) review the uncommitted diff before commit. Each batch is fresh, and clean reviews from a failed batch are not reused.

- Batch 1 (geometry, resources and performance; card fidelity and visuals; maintainability, docs and test gaps) did not pass. The geometry and card reviewers returned clean. The maintainability reviewer found a real gap: `check.html` reported whether clones share geometry and materials but left that result out of its pass condition, so a clone that duplicated resources would still have passed. Resource sharing (with matching mesh counts) is now part of the variants check, and `check.json` was regenerated (all pass).
- Batch 2 (same three angles, fresh reviewers): all three returned clean. The commit followed this batch.

## Limitations

- The card art is a small raster. The custard's profile, the drips and the face's sizes are read from a few pixels and tuned side by side with the card.
- The card is a cartoon with its own perspective: its caramel cap looks flatter and its top less open than any single camera shows. The model keeps the card's proportions of plate, custard, caramel band and strawberry, but its top is a little more visible from the card's angle.
- The card's face is a little left of centre and slightly tilted. Here it is centred on the front, as the coordinate contract asks.
- The card's caramel highlights are painted cream streaks. Here they come from the scene's lights on a glossy clearcoat.
- The plate's inner wall catches a faint pink reflection from the room environment that the flat card does not have.
- `check.html` mirrors a few recipe facts (the plate floor height, the number of segments at each detail level, the 60 vertices of each seed, and that the berry's last vertex is its calyx pole) to split the merged meshes. If those change in the recipe, the check must change with them.
- The menu icon atlas is not regenerated here. The parent regenerates it after integration.
