# Eel polish

Scope: `src/client/food-assets/eel.ts` (exported recipe `eel` kept), evidence under `evidence/polish/eel/`, and this note. No shared file (food-core, registry, scene, UI, icon atlas, package or config) was touched, and no textures were added under `public/assets/polish/`. All textures are procedural canvases. Eel has no variants in `src/game/catalog.ts` (8 copies, "One eel -3. Two or more eel score 7 in total."), so the single recipe covers the whole family and ignores the variant argument. There are no fruit icons or roll counts to show.

## References

- Official card crop `public/assets/reference/eel.png`, cut from the card guide on page 6 of `references/official-rules.pdf`. The same card rendered from the PDF at 400 dpi is saved as `evidence/polish/eel/official-card-pdf.png`, and an enlarged view of its face as `official-face-zoom.png`. The PDF render has shifted colours (the blue background turns purple), so the palette was sampled from the official crop and the shapes were read from the PDF render.
- Rules text (`references/official-rules.txt`): "You might not enjoy your first taste of eel, but it sure grows on you! If you have 1 eel, you lose 3 points. If you have 2 or more eel, you score 7 points."

The card shows one long unagi fillet on a rice pillow, standing on a slatted wooden geta. The fillet's left end sweeps up into a tall curl, and its right end droops past the rice to a point near the board. Its top is a glossy red-orange glaze with darker red patches, orange flecks and white gloss dashes along the front edge. Under the glaze, the fillet's edge shows a thick tan flesh band and a dark skin line underneath. A wide black nori band crosses the fillet right of centre and wraps down over the rice, leaning slightly to the right. Left of the band, the rice has a sleepy face: closed eyes drawn as dark red "‿" arcs, a thin brow above the right eye (the left brow is lost in the shadow under the fillet), a small smile with a green tongue at its right corner, and pink cheeks with a dark red mark. The face is tilted slightly, so the right side sits lower. The geta has a tray with a raised frame and slats running left to right, a thick bar under it whose rounded ends stick out at both sides, and two round feet whose ends show at the front.

## Before

The previous model was a wide, flat brown slab with dark stripes on a plain rice mound, with loose sesame seeds above it and a narrow nori band whose top and bottom pieces did not meet. It had a generic winking face and no geta. The curl, the droop, the red-orange glaze, the tan and dark edge layers, the card face and the board were all missing. It had 8 draw calls and 29.7k triangles at high detail (most of them instanced rice grains), and 7 draw calls and 6.3k triangles at low detail. Some grains reached 0.025 below the base.

## After

- Geta (`eel-wood`, a tileable grain texture times per-piece vertex colours): two round feet along z (radius 0.05) whose lighter end grain shows at the front and back, a rounded bar under the front edge and another under the back edge, with lighter ends that stick out past the tray, a tray slab, a raised frame and seven slats running left to right. The slat tops are at y = 0.16.
- Rice pillow (`eel-rice`): a seeded grid surface with a flat base, a rounded foot rim and a pillow dome (about 0.62 by 0.36, 0.18 tall). Clumpy lumps break up the silhouette everywhere except a smooth window on the front, where the face sits. It uses a dish-owned painted grain map with a matching bump map, and vertex shading that darkens the foot and the top under the fillet's overhang. The card shows soft, fine rice, so there are no instanced grains, which would also poke through the face.
- Fillet (`eel-fillet`): one closed tube around a centripetal Catmull-Rom spline. The cross-section is a rounded rectangle, domed on top, whose front and back edges sag onto the rice. It is widest over the rice, stays broad into the left curl, and tapers to a point at the right tip, which also swings slightly forward. The curl rises to y = 0.605. The droop passes 0.011 above the tray frame, and its tip ends just past the tray, 0.04 above the bar. The texture runs along the fillet in u and around the cross-section in v. It paints the glaze on top (deeper red at the edges, with darker patches and orange flecks), a cream-to-tan flesh band along both edges and dark brown skin underneath, with soft white gloss dashes just inside the front edge of the glaze. The layer boundaries come from the same cross-section constants as the mesh. A grey bump map from the same pattern gives the glaze a caramelised surface under a clearcoat.
- Nori band (`eel-nori`): a taut strip in a plane tilted 0.14 rad about z, so it leans right toward the bottom, as on the card. Its profile is the convex hull of every rice and fillet point inside the band's 0.15 width, projected onto that plane, so it wraps up the rice front, over the fillet and down the rice back without either surface poking through at the band's edges. It sits 0.0025 off that hull and is 0.009 thick.
- Face (`eel-face`, one vertex-coloured, shadowless material): flat shapes drawn in face coordinates, tessellated and laid exactly onto the analytic front surface of the rice, oriented by its normal. They are two closed "‿" eyes, thin brows, a small smile, a green tongue with a darker outline at the right corner of the mouth, and pink blush ovals with a dark red mark. The whole face is rolled by -0.07 rad, so the right side sits lower, as on the card. Every decal vertex is checked at build time: if one would leave the lump-free face window, drop below the foot rim or reach the pillow's silhouette (where it would float beside the rice), the recipe throws instead of building a floating sliver.
- Low detail: coarser rice, fillet, band and decal grids, and plain boxes for the tray parts. It drops the brows, the blush marks and the tongue outline, which vanish at opponent-plate scale. The eyes, mouth, tongue, blush, band, fillet layers and geta stay.
- The loose sesame seeds and the winking face of the previous model are gone, because the card has neither.

## Coordinate contract and footprint

The model is centred at x = z = 0, with its base at y = 0, and faces +z. Figures are from `evidence/polish/eel/model-stats.json`.

| | Before | After |
| --- | --- | --- |
| x range | -0.48 to 0.48 | -0.5 to 0.476 |
| z range | -0.257 to 0.257 | -0.25 to 0.25 |
| y range | -0.025 to 0.452 | 0 to 0.605 |
| Largest x/z radius | at most 0.544 (box corner) | 0.516 (rounded bar ends) |

The largest horizontal radius stays inside the previous box corner. On the hand plate (rim radius 0.54, food scale 0.92) the eel reaches a radius of 0.475, and the bar ends clear the plate's rising rim. The model fits the 1.05 by 0.62 by 1.0 dish pick proxy. It is taller than before because the card's fillet curls up high and the dish now stands on a geta. It is still lower than the temaki (0.875).

## Resources and performance

- Material keys: `eel-wood`, `eel-rice`, `eel-fillet`, `eel-nori` and `eel-face`. Texture keys: `tex:eel-wood`, `tex:eel-rice`, `tex:eel-rice-bump`, `tex:eel-fillet`, `tex:eel-fillet-bump` and `tex:eel-nori`. No core material or texture is used.
- `compact` merges the geometry by material, so there are 5 draw calls at both detail levels (before: 8 and 7). There are no instanced meshes. Clones share the merged geometry and materials, and nothing is changed per frame. The face material casts no shadow.
- Triangles: 17.4k at high detail and 4.4k at low detail (before: 29.7k and 6.3k).
- Template build time in the task browser: 41 to 73 ms at high detail and 10 to 45 ms at low detail, depending on whether the dish textures are painted in the same build. Salmon nigiri measured 35 to 60 ms in the same page. The timings are noisy on this shared machine. This is a one-time cost per detail level.

## Evidence

- `before-views.png`, `after-views.png`: the same harness (`harness.html`, 1860 by 980) for both versions. It shows high and low detail at front, card angle (30 degrees), oblique (the icon-atlas direction), side, back and top. Below that are high-detail close-ups and table-scale thumbnails.
- `after-inspect-high.png`, `after-inspect-low.png` (`inspect.html`, 1800 by 600, `?detail=low` for the second): left side, underside, low front, back-left oblique, the curl, the droop over the tray, a 40 degree card angle, the face, the band over fillet and rice, and the fillet's underside from the back.
- `after-card-angle.png` (`compare.html?elev=30`, 1240 by 540): the official crop beside a large render from a 30 degree camera.
- `before-scene.png`, `after-scene.png`: the real `SushiScene` (`scene.html`, 1440 by 900). Eel is in the hand tray (two of them), on the own plate (two of them, next to a salmon nigiri) and on an opponent plate.
- `card-comparison.png`: the official card's dish, the before and after card-angle renders, the large after render, and before and after crops of the own plate in the real scene. Rebuild it with `python3 -I compose-comparison.py` in the evidence directory.
- `official-card-pdf.png`, `official-face-zoom.png`: the card rendered from the rules PDF at 400 dpi, and its face enlarged.
- `model-stats.json`: bounds, draw calls, triangles per material, textures and build times. `verify-scene.json`: scene lifecycle results.
- To reproduce, run `vite --port <port>` from the repository root and open the pages at the sizes above. The before images were taken from the previous recipe before it was replaced.

## Checks

- `pnpm check` (`tsc --noEmit`): clean.
- Browser renders in an isolated task-browser context (`polish-eel`): the harness, both inspection sheets, the card comparison and the real scene, all inspected. Front, side, oblique, back, top, underside and low views were checked for floating parts, intersections and missing faces. The fillet rests on the rice where it crosses it and overhangs the rice's shoulders as on the card; the band hugs both; the right tip stays above the tray frame; the face lies flush on the smooth window. Problems found and fixed during this work:
  - The high-detail left brow reached past the rice dome's silhouette, where the surface depth clamps to zero, so part of it floated beside the rice under the fillet (found by review batch 1). The face moved right and its roll eased, the brows moved lower and inward, and the build-time decal check described above now rejects any such vertex.
  - At low detail, the fillet's top poked through the left edge of the nori band, because the band followed the dish's cross-section at its centre plane only. The band now follows the hull of everything inside its full width.
- `scripts/verify-scene-browser.js` in the task-owned page: all 5 checks pass, with seat resources steady at 231 geometries. That script does not build eel, so an eel-specific run was added. It ran three rounds of 3 own-plate, 3 opponent-plate and 4 hand eel, clearing after each round. After the first round, which includes first-use uploads, the counts stay at 238 geometries live, 236 after clearing and 28 textures. Results: `verify-scene.json`.
- The rules and room suites were not run. This change touches only an isolated visual recipe, with no rules, network or UI code.

## Review

Three independent Codex reviewers (gpt-6.1-sol, reasoning effort xhigh) review the uncommitted diff before commit, each from a different angle. Every batch is fresh, and clean reviews from a failed batch are not reused.

- Batch 1: card fidelity and visual quality, CLEAN; resources, performance, maintainability, docs and test gaps, CLEAN; geometry and code correctness found the floating left brow described under Checks. The batch failed, the brow and the band edge were fixed, and the renders, stats and scene checks were redone.
- Batch 2 (fresh reviewers): geometry and code correctness, CLEAN; card fidelity and visual quality, CLEAN; resources, maintainability, docs and test gaps, CLEAN. The commit followed this batch.

## Limitations

- The card draws the fillet in a flattened perspective, so its top looks deeper than a real slice could be. The model keeps a believable 0.1 thick fillet, and the card's large glaze area shows from the game's 30 to 40 degree cameras rather than from the front.
- The green shape at the corner of the mouth is small and soft on the card, so it could be a tongue or a bit of garnish. It is modelled as a small green tongue shape where the card draws it.
- Under the scene's bright warm lights the glaze reads slightly lighter and pinker than on the card.
- From the left side, the curl shows its dark skin underside as a large dark area. The card never shows that side.
- The card shows only the right brow, with the left one lost in the shadow under the fillet. The model draws both brows a little lower than the card, because the top of the rice dome is too steep there for a flush decal.
- The shared icon atlas still shows the previous model until the parent regenerates it.
