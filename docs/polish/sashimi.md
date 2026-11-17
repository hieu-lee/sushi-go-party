# Sashimi polish

Scope: `src/client/food-assets/sashimi.ts` (exported recipe `sashimi` kept), evidence under `evidence/polish/sashimi/`, and this note. No shared file (food-core, registry, scene, UI, icon atlas, package or config) was touched, and no textures were added under `public/assets/polish/`. All textures are procedural canvases. Sashimi has no variants in `src/game/catalog.ts` (8 copies, "Sets of 3 score 10"), so the single recipe covers the whole family. There are no fruit icons or roll counts to show.

## References

- Official card crop `public/assets/reference/sashimi.png`. It comes from the card guide on page 6 of `references/official-rules.pdf`. The card art in the PDF is a 194 by 290 pixel raster, so the crop is already at the source resolution; it was enlarged with Lanczos filtering to read the faces.
- Rules text (`references/official-rules.txt`): "A true delicacy, sashimi takes time to fully appreciate. If you have 1 or 2 sashimi, you score 0. If you have 3 sashimi, you score 10."

The card shows three thick, glossy, rounded fish blocks shingled from front-left to back-right on a tall reddish-brown geta with two chunky leg blocks. Two serrated green shiso leaves stand behind the blocks on the left. The front block is hot pink. It laughs with squeezed "> <" eyes and an open mouth: a dark "w" cat lip over a red opening with an orange tongue. Its cheeks have three short hatch marks under a small white highlight. Its front face looks like a soft tub, with a raised lower lip below an inset panel. The orange block behind it smiles with closed "^ ^" eyes and has a red-orange blush with hatch marks. The pale pink block at the back has small dot eyes and a pink blush with hatch marks.

## Before

The previous model was a flat pale board on two dark feet, with three thin striped slabs (salmon, tuna, salmon) lying in a row at a slant, a flat dark leaf under them and a wasabi dab. The faces were generic. The order, colours, expressions, the upright shingled blocks, the shiso leaves and the tall geta from the card were all missing. It had 11 draw calls and 4.6k triangles at both detail levels.

## After

- Geta: a top of three rounded planks (0.86 by 0.5, 0.085 thick) on two chunky leg blocks inset from the ends, as on the card. The top surface is at y = 0.21. A dish-owned reddish-brown grain texture (`tex:sashimi-geta`) is box-projected, so the grain keeps one scale on every board and runs along the planks. The grain lines tile without a seam.
- Slices: each slice is a subdivided box with its edges rounded (radius 0.042), then shaped. The front gets a pillow bulge, a raised lower lip and a shallow inset panel above it, which gives the card's tub look. The back bulges slightly and the top is gently domed. From front to back the slices are hot pink, orange and pale pink. Each one steps right, back and taller, and leans back on the slice behind it. The back slice turns slightly so its right side shows, as on the card. Each slice is rested on the geta by its lowest rotated vertex, so nothing floats. Each fish has its own canvas texture with a soft vertical gradient and blurred fat bands (`tex:sashimi-tuna`, `tex:sashimi-salmon`, `tex:sashimi-whitefish`). The whitefish texture also fades to a paler lower-right corner. The materials are clearcoated for the card's glossy look.
- Shiso: two serrated leaves built on a grid. Each has saw teeth that lean towards the tip, a cupped blade, a midrib groove and a tip that curls back. They are textured with side veins and a pale midrib (`tex:sashimi-shiso`) and stand behind the salmon on the left, clear of the back slice.
- Faces: the card expressions are rebuilt as small raised parts. Ink strokes are flattened capsules and half-rings, and the mouth parts and blush ovals are flat shapes. The front slice has chevron eyes, the "w" lip, a red opening and an orange tongue, plus cheek hatch marks and highlights. The salmon has closed arc eyes and blush ovals with hatch marks. The back slice has dot eyes with catch-lights and blush ovals with hatch marks. Every face part goes through the same shaping function as the slice mesh, so it sits on the rendered surface, oriented by the local surface normal. All face parts share one vertex-coloured, shadowless material (`sashimi-face`).
- Low detail: coarser slice, leaf and plank grids. It skips the hatch marks and catch-lights, which vanish at opponent-plate scale. Eyes, mouths, blush ovals, leaves and the geta stay.
- The wasabi dab and the flat leaf of the previous model are gone, because the card has neither.

## Coordinate contract and footprint

The model is centred at x = z = 0, with its base at y = 0, and faces +z. Figures are from `evidence/polish/sashimi/model-stats.json`.

| | Before | After |
| --- | --- | --- |
| x range | -0.46 to 0.46 | -0.454 to 0.43 |
| z range | -0.265 to 0.26 | -0.312 to 0.25 |
| Top y | 0.29 | 0.518 |
| Largest x/z radius | about 0.528 (board corner) | 0.522 |

The largest horizontal radius stays inside the previous one, so the dish fits the same trays and plates: the hand plate has a radius of about 0.54 at a 0.92 food scale. The leaves reach past the back of the geta, but stay inside that radius. The model is taller than before because the card's blocks stand upright on a tall geta. It is still lower than the temaki (0.875).

## Resources and performance

- Material keys: `sashimi-geta`, `sashimi-shiso`, `sashimi-tuna`, `sashimi-salmon`, `sashimi-whitefish` and `sashimi-face`. Texture keys: `tex:sashimi-geta`, `tex:sashimi-shiso`, `tex:sashimi-tuna`, `tex:sashimi-salmon` and `tex:sashimi-whitefish`. No core material is used.
- `compact` merges the geometry by material, so there are 6 draw calls at both detail levels (before: 11). There are no instanced meshes. Clones share the merged geometry and materials, and nothing is changed per frame.
- Triangles: 18.0k at high detail and 6.5k at low detail (before: 4.6k at both).
- Warm template build time in the task browser: 52 to 81 ms at high detail and 24 to 29 ms at low detail. In the same page, nigiri measured 45 to 94 ms. This is a one-time cost per detail level. An earlier version placed face parts by ray casts and cost about 130 ms. The ray casts were replaced by the shaping function shared with the mesh.

## Evidence

- `before-views.png`, `after-views.png`: the same harness (`harness.html`, 1860 by 980) for both versions. It shows high and low detail at front, card angle (30 degrees), oblique (the icon-atlas direction), side, back and top. Below that are high-detail close-ups and table-scale thumbnails.
- `after-inspect-high.png`, `after-inspect-low.png` (`inspect.html`, 1800 by 600, `?detail=low` for the second): left side, underside, low front, back-left oblique, the leaf bases, slice contacts, a 40 degree card angle, and close-ups of the front face, the back faces and the top.
- `before-scene.png`, `after-scene.png`: the real `SushiScene` (`scene.html`, 1440 by 900). Sashimi is in the own hand tray, on the own plate (three of them, next to a nigiri) and on an opponent plate.
- `card-comparison.png`: the official card and its enlarged dish, beside the before and after card-angle renders, plus before and after crops of the real scene at table scale. Rebuild it with `python3 -I compose-comparison.py` in the evidence directory.
- `model-stats.json`: bounds, draw calls, triangles per material and build times. `verify-scene.json`: scene lifecycle results.
- To reproduce, run `vite --port <port>` from the repository root and open the three pages at the sizes above. The before images were taken from the previous recipe before it was replaced.

## Checks

- `pnpm check` (`tsc --noEmit`): clean.
- Browser renders in an isolated task-browser context (`polish-sashimi`): the harness, both inspection sheets and the real scene, all inspected. Front, side, oblique, back, top, underside and low views were checked for floating parts, intersections and missing faces. Problems found and fixed during this work:
  - The top face of each slice sampled the edge of a repeating texture, which blended in the base colour and showed a pale rectangle. Slice UVs now stay inside the tile.
  - In low detail, the coarse grid cut under the salmon's eyes, where the inset panel's top edge curved. The panel edges were moved out of the face area.
- `scripts/verify-scene-browser.js` in the task-owned page: all 5 checks pass, with seat resources steady at 238 geometries. That script does not build sashimi, so a sashimi-specific run was added. It ran three rounds of 3 own-plate, 3 opponent-plate and 4 hand sashimi, clearing after each round. After the first round, which includes first-use uploads, the counts stay at 247 geometries live, 245 after clearing and 24 textures. Results: `verify-scene.json`.
- The rules and room suites were not run. This change touches only an isolated visual recipe, with no rules, network or UI code.

## Review

Three independent Codex reviewers (gpt-6.1-sol, reasoning effort xhigh) review the uncommitted diff before commit, each from a different angle. Every batch is fresh, and clean reviews from a failed batch are not reused.

- Batch 1: geometry and code correctness, CLEAN; card fidelity and visual quality, CLEAN; resource ownership, performance, maintainability, docs accuracy and test gaps, CLEAN. The commit followed this batch.

## Limitations

- On the card the three blocks are about the same height, and the stepped look comes from the drawing's perspective. In 3D, the faces of the back slices would hide behind the front slice from the game's 30 to 40 degree views. So the salmon and the back slice are made taller (0.27 and 0.31, against 0.215 for the front slice), and their faces sit high on the front.
- The leaves read lighter in the seated scene than on the card, because the scene lights them from the front.
- At low detail the front slice has no cheek marks, since its blush is the slice colour and the hatch marks are dropped.
- The shared icon atlas still shows the previous model until the parent regenerates it.
