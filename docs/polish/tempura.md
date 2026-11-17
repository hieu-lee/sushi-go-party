# Tempura polish

Scope: `src/client/food-assets/tempura.ts` (exported recipe `tempura`), evidence in `evidence/polish/tempura/`, and this note. No shared files changed. No new textures were added under `public/assets/polish/`. Both textures are procedural canvases.

## References used

- Official card crop `public/assets/reference/tempura.png`, plus a 900 dpi re-render of the same card frame from `references/official-rules.pdf`, page 6 (index 5). It is saved as `evidence/polish/tempura/official-card-900dpi.png`, with the art area cropped to `official-card-art.png`. The card is built from small rasters, so the re-render is sharper but holds no extra detail.
- Rules text (`references/official-rules.txt`): "TEMPURA x2 = 5". A single tempura scores 0 and each pair scores 5. `src/game/catalog.ts` has no tempura variants, so one model covers every card. Any variant number passed in builds the same model.

## What the card shows

Two chunky fried shrimp lean together in a Λ. Their wide, bumpy heads sit at the front left and front right, and their red-orange two-lobed tails rise together at the back. They lie on a square of pale green-cream paper printed with a light diamond lattice. The paper sags into a round brown bamboo basket. Its corners ride over the thick rim, and the front corners poke out to the sides. The basket has small perforations. They show as dark dots on the visible floor at the front and as light holes in the rim wall. The left shrimp has open dot eyes with short raised brows, a white open grin with three small dots, and pink cheeks with red hatch marks. The right shrimp has closed "∩" eyes, a small "◡" smile and the same hatched cheeks.

## Visual changes

Before, two pale yellow horizontal shrimp lay side by side in a plain dark wooden bowl on a hexagonal sheet. Their tails stuck out past the rim at the right. The tube bodies were open at both ends, so the side views showed holes. Their faces were generic, and there was no paper pattern and no basket weave.

Now:

- **Shrimp bodies.** Each body is a closed surface of revolution around a gently arched spine. It has a round head cap, a club-shaped taper and a rounded tail end. 190 rounded batter lumps are combined by maximum, which gives the card's popcorn-cluster batter with creases between the puffs. The vertex colours run from deep orange in the creases to yellow-orange on the crests, with a few crumb flecks. The colours were tuned under the scene's real lighting, so the batter reads orange at table scale and not yellow. The lump layout is seeded per shrimp, so high and low detail have the same silhouette.
- **Pose.** The heads rest on the paper at the front left and front right. The bodies rise toward the back and the tails meet at the top, as on the card. Each shrimp is lowered at build time until its lowest vertex presses 0.004 into the paper surface, so nothing floats. The right shrimp's tail end sits further back, so the two tail fans layer without crossing.
- **Tails.** Each shrimp has a red-orange neck and two broad rounded lobes in a V. The lobes are slightly cupped, with darker edges and a lighter centre. They use a low-specular physical material. With a standard glossy material the key light washed the lobes to pink under ACES tone mapping.
- **Faces.** Every feature is a decal mapped onto the same analytic surface as the batter: eyes with a domed shape and catch-light, brows, the white grin with three dots, closed-eye arcs, the smile, pink cheeks and red hatch marks. The batter has no lumps under the face. They fade back in just beyond the cheeks, which matches the smooth face area on the card. There the body is a plain convex surface, so the rendered batter triangles always lie just inside it, at both detail levels. The decals are lifted 0.0024 to 0.0036 model units above that surface. A check on the real merged meshes (`decal-clearance-check.js`) samples every decal triangle and raycasts back onto the batter. At both detail levels no sample is covered by the batter and none floats, and the smallest clearance is 0.0012 (`decal-clearance.json`). Two earlier versions failed here. With 30 % of the lumps left under the face, the batter mesh rose through the closed-eye strokes and striped them. With 10 % of the lumps left, the low-detail outer cheek of the right shrimp dipped 0.0005 under the batter. Review batch 2 found that one.
- **Paper.** The sheet is a square with a fibrous diamond-lattice canvas texture. It lies on the basket floor out to radius 0.3. From there it spans the steep inner wall in a straight stiff cone to a plateau just above the rim crest. The front corners droop over the rim and the back corners stand up, as on the card. The sheet is tessellated 30 by 30 on high detail and 24 by 24 on low detail. A check on the real merged geometry (`paper-clearance-check.js`) samples 55 points in every paper triangle and raycasts down onto the basket mesh. No sample lies below the basket at either detail level, and the smallest clearance is 0.0033 (`paper-clearance.json`). Two earlier versions failed here. The first followed the wall exactly, and the rim bead poked through the low-detail paper. The second used a 16 by 16 low-detail grid, and triangles that spanned the bends at the rim dipped up to 0.0055 into the rim bead. Review batch 1 found that one.
- **Basket.** A lathe profile with an outer wall, a thick rounded rim bead, an inner wall and a floor. Its UVs follow arc length, so one canvas texture places a woven strip pattern on the walls and floor, diagonal binding on the rim, and rows of perforations on the outer wall, inner wall and floor. The basket is one draw call.

## Coordinate contract and footprint

The model is centred at x = z = 0 with its base at y = 0, and the faces look toward +z. Bounds (`evidence/polish/tempura/model-stats.json`):

| | Before | After |
| --- | --- | --- |
| x half-extent | -0.46 to 0.538 (the tails stuck out) | ±0.455 |
| z half-extent | ±0.46 | ±0.455 |
| top y | 0.438 | 0.547 |

The paper corners reach a radius of about 0.5 on the diagonals, so the x and z extents stay at the basket's 0.455. The raised tails make the model taller. It stays inside the scene's pick proxy, which is 0.62 high. On a hand-tray plate the top is about 0.28 above the tray content, far below the tray dome.

## Resources and performance

- Material keys carry the dish name: `tempura-batter`, `tempura-tail`, `tempura-basket`, `tempura-paper` and `tempura-grin`. Texture keys are `tex:tempura-basket` and `tex:tempura-paper`. The face materials (`face-ink`, `face-shine`, `face-blush`, `face-mouth`) are shared from `food-core`.
- `compact` merges the geometry by material: 9 draw calls on high detail, as before, and 7 on low detail. Low detail skips the eye catch-lights and cheek hatch marks.
- Triangles: 16.1k on high detail (before: 6.9k) and 6.5k on low detail (before: 6.9k). Opponent plates use low detail.
- The recipe runs once per detail level. Clones share the merged geometry and materials, and no resource changes per frame. In a quiet run, a warm rebuild after `disposeFoodResources()` took 26 to 38 ms on high detail and 9 to 14 ms on low detail in the task browser. The high figure includes generating both canvas textures again. Before, a cold build took about 13 and 10 ms. Later, under load from other work on the same host, tempura measured 100 to 166 ms and 34 to 52 ms. The nigiri control slowed by the same factor in that run (49 to 137 ms against its documented 15 to 50 ms), so the rise came from the host, not from the recipe.

## Checks run

- `pnpm check` (`tsc --noEmit`): pass.
- Isolated Vite harness under `tmp/` (gitignored, not committed). It renders only `createFood('tempura')` with lights that match the scene's hemisphere, key, rim and fill colours and intensities, the scene's room environment intensity and ACES exposure, and a shadow-receiving ground. It renders front, oblique, both sides, back oblique, top, low front, table-seat and menu-icon angles at high and low detail. It also renders macros of both faces, the tails from front, back, top and side, the rim and paper edges, and the raised tail. The card angle is set beside the official art. Each view was checked for floating parts, intersecting surfaces and missing faces. Evidence: `before-views-high.png`, `before-views-low.png`, `after-views-high.png`, `after-views-low.png`, `after-macros-high.png`, `after-macros-low.png`, `before-card-compare.png`, `after-card-compare.png` and `official-comparison.png`.
- Paper clearance on the real merged geometry at both detail levels: no sampled point lies below the basket (`paper-clearance-check.js`, `paper-clearance.json`).
- Face decal clearance on the real merged geometry at both detail levels: no sample of the ink, shine, blush, hatch or grin decals is covered by the batter, and none floats more than 0.02 above it (`decal-clearance-check.js`, `decal-clearance.json`).
- Resource check in the harness at both detail levels: clones share geometry, positions contain no NaN, every material is a `tempura-*` key or one of the listed shared face materials, and every variant value (none, 0, 1, 2, 7) builds the same bounds. A rebuild after `disposeFoodResources()` works.
- Actual table scale in a real `SushiScene` at 1600 by 900: tempura in the hand tray (on the scene's small plates) and on the own plate, with two and six seats. In the six-seat game the low-detail opponent plates still read as two orange shrimp with red tails in a basket. Evidence: `before-table.png`, `after-table.png`, `table-zoom-compare.png`, `before-table-6p.png`, `after-table-6p.png` and `table-6p-opponent-zoom.png`.
- `scripts/verify-scene-browser.js` in the task-owned page at 640 by 400: all 5 checks pass on the final code (`verify-scene.json`). The renderer held the same geometry count in every match of a run. The count was 235 or 236 depending on what the page had built before. One earlier run under host load timed out at its 20-second "scene idle" wait, and the rerun in a fresh page passed. The same script with tempura in place of nigiri also passes all checks (`verify-scene-tempura.js`, result `verify-scene-tempura.json`). That run puts tempura on the plate and in the hand, opens the dome, keeps seat resources bounded, and runs the 2-seat and 6-seat transfers with card id reuse.
- The rules and room suites were not run. This change touches only an isolated visual recipe.

## Review

Three independent Codex reviewers (gpt-6.1-sol, reasoning effort xhigh) review the uncommitted diff before commit. Each batch is fresh, and clean reviews from a failed batch are not reused.

- Batch 1 (geometry correctness, card fidelity and visuals, resources and maintainability): failed. The card-fidelity reviewer and the resources reviewer returned clean. The geometry reviewer found a real issue. On the 16 by 16 low-detail paper grid, the interiors of triangles that spanned the bends at the rim dipped 0.0055 below the rim bead, so the basket showed through the sheet on opponent dishes. My earlier check sampled only radial chords and missed it. The fix raises the low-detail grid to 24 by 24. The new real-geometry clearance check confirms it.
- Batch 2 (geometry and edge cases, card fidelity and visuals, resources and documentation accuracy): failed. The card-fidelity reviewer and the resources reviewer returned clean. The geometry reviewer found a real issue. At low detail, the right shrimp's outer cheek blush dipped about 0.0005 under the coarse batter mesh, so part of it disappeared in close oblique views. The fix removes the remaining lumps under the face, so the face patch is a plain convex surface. A real-geometry decal clearance check now covers every face decal at both detail levels.
- Batch 3 (geometry and edge cases, card fidelity and visuals, resources and documentation accuracy): all three returned clean. The commit followed this batch.

## Limitations

- The card art is a small raster (about 100 by 135 points in the rules PDF). Fine details such as the exact brow angles and the number of grin dots are interpreted from a few pixels.
- The idle hero belt carries a tempura decor plate, but no idle capture shows it, because the belt position at capture time hid it.
- The menu icon atlas is not regenerated here. The parent regenerates it after integration.
