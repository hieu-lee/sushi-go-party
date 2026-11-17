# Spoon polish

Scope: `src/client/food-assets/spoon.ts` (exported recipe `spoonProp`, unchanged), evidence in `evidence/polish/spoon/`, and this note. No shared files changed. No textures were added under `public/assets/polish/`. The only texture is a small procedural canvas for the face.

## References used

- Official card crop `public/assets/reference/spoon.png`. The same card is printed on page 7 of `references/official-rules.pdf` (the Specials guide). Its art there is built from small raster tiles, not one embedded image, so the card frame was rendered at 900 dpi instead (`evidence/polish/spoon/official-card-900dpi.png`). The spoon and its plate are cropped from that render to `official-card-dish.png` (710 by 650 pixels). The small spoon icon in the card's top-left corner is outside the crop.
- Rules text (`references/official-rules.txt`): "SPOON (only use in 3-8 player games)", "ASK FOR ANY CARD. FIRST PLAYER TO LEFT WITH IT IN HAND SWAPS IT FOR THIS." `src/game/catalog.ts` lists no spoon variants. The three spoon cards carry the bonus-action order numbers 4, 5 and 6 (`ACTION_ORDER_NUMBERS`), which are stored as the card's order, not its variant, and the art is otherwise the same. So one model covers every spoon card, and any variant value builds the same model.

## What the card shows

A glossy, saturated red porcelain soup spoon (a Chinese renge) rests on a round black plate. The bowl is deep and broad, with a round front, and its back narrows smoothly into a long handle. The handle widens a little toward a rounded paddle end and rises steeply to the upper right, past the back of the plate. A shallow channel runs along the handle between raised edges. A thick, rounded rim with a light pink edge runs all the way round. The inside is a lighter, pinker red than the outside. A small face is painted on the bowl floor: two dark maroon eyes with a white shine at their outer lower edge, dark red cheeks with three small dark dots just below and outside the eyes, and a tiny dark mouth. The mouth is a short stroke that forks at one end, like a Y on its side. The plate is plain black. The card's corner icon is a card marking, not part of the dish, so the model leaves it out.

## Visual changes

Before, the spoon was a coral, shallow, frying-pan-like oval bowl with a thin round stick handle, no plate, and the shared generic happy face (arched eyes, an open mouth with a tongue, pink blush) on the outside of the front wall. None of this matched the card: the colour, the bowl shape, the handle, the plate and the face were all different.

Now:

- **Spoon shell.** One closed, watertight shell with vertex colours. Between the bowl's widest point and the start of the handle's round end it is a run of cross-sections across the spoon's axis. Each section goes across the top (outer quarter round, rim, inner fillet, cavity and back out) and returns along the underside. The cross-section shapes are superellipse-like curves, so the cavity has a soft floor and steep walls and the underside is flat with rounded edges. Along the axis the outline narrows from the bowl to the neck with a cosine curve and widens again to the paddle. The cavity rises from the deep bowl into the shallow handle channel over the bowl's back wall, the underside rises from the flat bowl bottom to the handle's underside, and the rim top rises along an eased slope into the handle.
- **Round ends.** The bowl's round front and the handle's round end are fans of half sections around the centre of the first and last section. Their outlines are ellipses, and the rim keeps its width all the way round. The fans reuse the boundary sections' vertices, and their poles sit on the flat bowl floor, the channel floor and the flat undersides, where they cannot show. An earlier version used cross-sections all the way to the tips. That left a visible crease and a notch in the rim at the bowl's tip, because the sections collapse there.
- **Colour.** The rim is the brightest red, the cavity walls are deep red, the bowl floor is a pinker red, and the outside darkens toward the base, as on the card. The colours were tuned by sampling rendered pixels against the card at the card's view. The ceramic material keeps a moderate clearcoat and a low specular level, so the red stays saturated under the room light instead of washing out to coral.
- **Plate.** A round black plate as a lathe profile, with a foot ring, a sloped underside, a rounded rim and a flat floor. It has a low specular level so it reads as black, with a soft highlight on the rim.
- **Placement and proportions.** These were fitted to the card with an orthographic camera registered on the card's black plate. The plate's ellipse in the crop (centre 309, 490; half-width 261 pixels; half-height 145 pixels) gives a view about 33.7 degrees above the table and the scale. `fit-silhouette.py` thresholds the red ceramic in the card and in the render and reports their overlap. The silhouette overlap (intersection over union) is 0.752 on high detail and 0.751 on low detail (`after-silhouette-overlay.png` draws the card's outline over the render). The spoon is 0.72 long in plan, the bowl 0.396 wide, and the handle rises at a slope of 1.0 to a top of 0.412. The plate's radius is 0.331. Seen from above, the spoon lies at 39.5 degrees to the x axis, with its handle to the back right.
- **Face.** The card's eyes, shines, cheeks and mouth were unprojected from their card pixels onto the bowl floor through the registered card view. That gives the face's centre, the direction of its eye line and the eye spacing (0.2). Each feature is then described in eye spacings. The face is one canvas texture (1024 by 350 pixels) on a decal. The decal is cut from the spoon shell's own cavity triangles that reach into the face's rectangle, with each vertex lifted 0.0012 along its normal. It therefore follows the faceted floor exactly at both detail levels. An earlier decal was a separate grid on the ideal curved floor. Measured against the real faceted floor, it dipped up to 0.4 mm below it in places on high detail and floated 0.5 to 3.4 mm above it on low detail, and at the back it spread past the rim. The texture is clamped to its transparent border, so the decal shows nothing outside the face. The eyes are slightly larger than the measured card sizes so they still read at table scale.

## Coordinate contract and footprint

The plate is centred at x = z = 0 with its base at y = 0. The face looks up out of the bowl, with its top away from a viewer at +z. Bounds (`evidence/polish/spoon/check.json`):

| | Before | After |
| --- | --- | --- |
| x extent | -0.394 to 0.498 | -0.331 to 0.421 |
| z extent | -0.307 to 0.289 | -0.461 to 0.331 |
| top y | 0.26 | 0.412 (high), 0.413 (low) |

Everything stays within 0.5 of the centre on both axes, so the dish fits the scene's small plates and its 1.05 by 0.62 by 1.0 pick proxy. The handle's end overhangs the back right of the black plate, as on the card. The model is taller than before. `check.html?only=dome` copies the hand tray's closed dome and slot layout from `scene.ts` (the same copy as the chopsticks check) and measures the largest height of any vertex above the closed dome over hands of 1 to 10 cards. The old model stays 0.181 below the dome (`before-dome.json`) and the new one 0.089 below it, so the handle never pokes through.

## Resources and performance

- Material keys carry the dish name: `spoon-ceramic`, `spoon-face` and `spoon-plate`. The texture key is `tex:spoon-face`. No shared food-core material is used or changed.
- `compact` merges the geometry by material into 3 draw calls at both detail levels (before: 5).
- Triangles: 21.1k on high detail (17.5k shell, 2.3k plate, 1.2k face decal) and 4.1k on low detail (before: 3.0k on both). Opponent plates use low detail. Low detail uses fewer sections, fan rays, cross-section points and plate segments, all in one typed table (`DETAIL`).
- The recipe runs once per detail level and holds no per-frame state. Clones share the merged geometry and materials. Warm rebuilds after `disposeFoodResources()` took 12.7 to 28.7 ms on high detail and 2.4 to 5.9 ms on low detail (`check.json`). An earlier version welded the shell with `mergeVertices`, which alone took 150 to 200 ms. The shell now shares the seam vertices by construction instead.

## Checks run

- `pnpm check` (`tsc --noEmit`): pass.
- Render harness `evidence/polish/spoon/harness.html` on a task-owned Vite dev server. It renders only `createFood('spoon')` with the scene's hemisphere, key, rim and fill lights, the scene's room environment intensity and ACES exposure, and a shadow-receiving ground. It shows front, card view, oblique, both sides, back, back oblique, top, table camera and underside views at high and low detail. It also has close-ups of the face from above and at the card view, the bowl tip and rim, the bowl's back and neck, the handle end, the handle channel, the bowl resting on the plate and the plate rim. A custom mode renders one view with an optional wireframe overlay, which was used to find and fix the tip crease. Each view was checked for floating parts, intersecting surfaces and missing faces. The card mode renders the registered card view beside the official art. Evidence: `before-views-high.png`, `before-views-low.png`, `before-macros-high.png`, `before-card-compare.png`, `after-views-high.png`, `after-views-low.png`, `after-macros-high.png`, `after-macros-low.png`, `after-card-compare.png`, `after-card-compare-low.png`, `after-silhouette-overlay.png`, `official-comparison.png` and `face-comparison.png`.
- Geometry checks on the real merged meshes at both detail levels (`check.html`, result `check.json`, all pass):
  - The spoon shell and the plate are closed and consistently wound: every edge is used exactly twice, once in each direction. Both have positive volume. Every triangle of every mesh faces the same way as its vertex normals. No position or normal is NaN.
  - Vertical rays over the spoon's footprint all cross the shell an even number of times (rays that graze a surface are skipped).
  - Wall thickness, measured from every fifth shell vertex along its inward normal, is at least 0.0073 on high detail and 0.010 on low detail. The thinnest crossing is the rounded edge at the end of the steep handle, where the ray cuts the 0.015 rim bead at an angle. Over the bowl (up to 0.28 along the axis) the same measure is at least 0.0136 on high detail and 0.014 on low detail, with a median of 0.019.
  - The spoon's lowest point is exactly on the plate floor (0.022). No spoon vertex lies below the plate's top surface, and the part that touches the floor stays within radius 0.193, inside the plate's flat floor (0.256).
  - The face decal lies 0.0012 to 0.0059 above the real faceted shell, measured at every decal vertex, triangle centre and edge midpoint. The larger gaps are where the decal reaches up the steep walls, where the face texture is transparent.
  - Variants: variant values none, 0, 1, 4, 5, 6 and 7 build identical geometry at both detail levels. Clones share geometry and materials.
  - The footprint stays within 0.5 of the centre, and the base is at y = 0.
- Actual table scale in a real `SushiScene` at 1600 by 900 (`scene.html`): spoons in the hand tray, on the own plate and on opponent plates, with two and six seats, with the dome open and closed, and with a 10-card hand of spoons. Evidence: `before-table.png`, `after-table.png`, `table-zoom-compare.png`, `before-table-6p.png`, `after-table-6p.png`, `table-6p-opponent-zoom.png`, `before-table-covered-full-hand.png`, `after-table-covered-full-hand.png` and `after-table-full-hand.png`. At table scale the red renge, its rising handle and the black plate read clearly, and the eyes and mouth are visible on the own plate. On the far low-detail opponent plates the dish still reads as a red spoon on a black plate.
- `scripts/verify-scene-browser.js` in the task-owned page at 640 by 400: all 5 checks pass (`verify-scene.json`). The first run in that page reported geometries 225, 226 and 226 for the bounded-resources check while the other four passed. The rerun after a reload passed all five. That flow builds no spoon. The same script with spoons in place of nigiri (`verify-scene-spoon.js`, result `verify-scene-spoon.json`) passes all checks. It puts spoons on the plate and in the hand, opens the dome, keeps seat resources bounded (227 geometries in every match), and runs the 2-seat and 6-seat transfers with card id reuse.
- `compose-comparison.py` rebuilds the comparison sheets from the saved screenshots.
- The rules and room suites were not run. This change touches only an isolated visual recipe.

## Review

Three independent Codex reviewers (gpt-6.1-sol, reasoning effort xhigh) review the uncommitted diff before commit. Each batch is fresh, and clean reviews from a failed batch are not reused.

- Batch 1 (geometry correctness and contract; card fidelity and visual quality; resources, maintainability and test gaps): all three returned clean. The commit followed this batch.

## Limitations

- The card art is low resolution (the face is about 25 pixels across in the embedded art). The eye shapes, the cheek dots and especially the mouth's forked stroke are interpreted from a few pixels.
- The card's perspective is an illustration, not an exact projection. The model matches the card's silhouette to an overlap of 0.75. The handle's base on the card curves a little further left than the model's.
- The face is fitted at the card's view. Seen straight from above, the right eye sits where the floor starts to rise into the back wall, so it looks slightly stretched from low front angles.
- The scene still puts every hand dish on its own small round plate, so the black plate sits on a scene plate in the hand tray. Changing that is outside this task.
- The card's spoon corner icon is not modelled.
- The menu icon atlas is not regenerated here. The parent regenerates it after integration.
