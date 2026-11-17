# Nigiri polish (egg, salmon, squid)

Scope: `src/client/food-assets/nigiri.ts` (exported recipe `nigiri`), evidence in `evidence/polish/nigiri/`, and this note. No shared files changed. No new textures were added under `public/assets/polish/`. All textures are procedural canvases.

## References used

- Official card crop `public/assets/reference/nigiri.png` (Salmon Nigiri card), plus a 600 dpi re-render of the same card from `references/official-rules.pdf`, page 8.
- Egg and squid art: the card guide shows only the salmon card. The Nigiri menu tile shows all three nigiri. The clearest copy is on the "Card Selections" page of `references/official-rules-revised.pdf` (page 3, 1400 dpi render). It is saved as `evidence/polish/nigiri/official-tile-icons.png`.
- Rules text (`references/official-rules.txt`): egg 1, salmon 2, squid 3 points. These match `NIGIRI_VARIANTS` in `src/game/catalog.ts` (variant 1 egg, 2 salmon, 3 squid).

## Visual changes

All three share a new rice pillow. It is a lumpy superellipsoid with a flat base and a wider bottom, which gives the soft "sitting" silhouette of the card art. Instanced grains go only on the visible sides. The top under the topping is a separate grain-free cap, so the grain budget lands where it can be seen. A face is drawn on the front of the rice in every variant. Each feature is placed on the real rice surface and lifted just clear of the grains. The faces use the card's style: small black eyes with a catch-light, a thin dark mouth stroke, and pink blush ovals with three small hatch marks.

- **Egg (variant 1):** Before, a thin flat omelette slab sat on a low rice oval, the nori band floated above the slab, and the face was hidden. Now the rice is a taller, boxier block, as on the tile. A thick rounded tamago block sits on it. The block has a pale top and golden sides with folded-layer lines, and its underside sags to sit on the rice. A wide black nori band sits right of centre. It follows the convex hull of the tamago and rice cross-section, so it wraps tightly over the top and down the front and back of the rice, and it bridges the crease between them. The face is left of the band, with dot eyes and the card's wavy "ω" mouth.
- **Salmon (variant 2):** Before, a flat pink slab with a plain smile. Now a thick, saturated orange slice arches over the dome and hangs nearly to the base on both sides. The left end hangs slightly lower, as on the card. Curved cream fat stripes run across the slice. The face matches the card: an open left eye, a winking "∩" right eye, and a small smile.
- **Squid (variant 3):** Before, a flat slab with three tentacles that are not on the card. Now a glossy off-white slice lies across a wide rice block, with ends that flare up and widen. Faint score lines run over the slice. A cluster of chopped green scallion bits sits on top, as on the tile. The face has dot eyes, worried brows (inner ends raised) and a wobbly mouth, which reads as the card's sheepish expression.

Unknown or missing variants still fall back to salmon, the card art. `createFood('egg-nigiri')` and the other name aliases resolve as before.

## Coordinate contract and footprint

The model is centred at x = z = 0, with its base at y = 0, and faces +z. The footprint stays inside the previous envelope (`evidence/polish/nigiri/model-stats.json`):

| Variant | Before x / z half-extent, top y | After x / z half-extent, top y |
| --- | --- | --- |
| Egg | 0.40 / 0.257, 0.462 | 0.319 / 0.228, 0.453 |
| Salmon | 0.465 / 0.273, 0.429 | 0.467 / 0.235, 0.432 |
| Squid | 0.504 / 0.24, 0.38 | 0.471 / 0.235, 0.42 |

High-detail grains can dip about 0.03 below y = 0, which is the same as before. They are hidden by the plate.

## Resources and performance

- Material and texture cache keys carry the dish name: `nigiri-salmon`, `nigiri-squid`, `nigiri-tamago`, `nigiri-nori`, `nigiri-scallion`, `nigiri-blush-line`, and `tex:nigiri-salmon`, `tex:nigiri-squid`, `tex:nigiri-tamago`, `tex:nigiri-nori`. The face, rice and grain materials are shared from `food-core`. The grain layout keys are `nigiri-<kind>-pillow`.
- The recipe runs once per variant and detail level. Its geometry is merged by material in `compact`, so there are 4 to 8 draw calls per nigiri, counting the instanced grain mesh on high detail (before: 5 to 8). Clones share the merged geometry and materials, and nothing is changed per frame.
- Detail is placed during the build by ray probes against small grid patches, and the nori band uses one plane cross-section pass. Warm template build time is 15 to 50 ms per variant and detail, against 9 to 37 ms before. This is a one-time cost.
- Triangles, high detail: 6.1k to 9.2k (before: 3.4k to 5.2k), with 833 to 900 instanced grains (before: 650). Low detail: 3.9k to 5.3k (before: 3.4k to 5.2k). Low detail skips grains, eye catch-lights and blush hatch marks.

## Checks run

- `pnpm check` (`tsc --noEmit`): pass.
- Isolated Vite harness, with neutral hemisphere and sun lighting, a shadow-receiving ground and `createFood` only. It rendered egg, salmon and squid from the front, oblique, side, back-oblique and top, plus low detail. It was compared with the official crop and tile. Each view was checked for floating parts, intersections and missing faces. Evidence: `before-closeup.png`, `after-closeup.png`, `before-hero.png`, `after-hero.png` and `official-comparison.png`.
- Actual table scale: a real `SushiScene` with the three variants in the own hand tray and on the own plate (including squid on wasabi), and opponents at low detail, at 1600x900. Evidence: `before-table.png`, `after-table.png` and `table-zoom-compare.png`. The idle hero plate is in `after-idle.png`.
- `scripts/verify-scene-browser.js` in the task-owned page: all 5 checks pass (nigiri lands on wasabi, dome opens, seat resources stay bounded at 239 geometries, 2-seat and 6-seat transfer and reuse). Result: `verify-scene.json`.
- The rules and room suites were not run. This change touches only an isolated visual recipe.

## Review

Three independent Codex reviewers (gpt-6.1-sol, reasoning effort xhigh) review the uncommitted diff before commit. Each batch is fresh, and clean reviews from a failed batch are not reused.

- Batch 1 (geometry correctness, card fidelity and visuals, resources and maintainability): failed. The card-fidelity reviewer returned clean. The other two reported the same real issue: the documented draw-call range left out the instanced grain mesh. It is corrected above. There were no code findings.
- Batch 2 (geometry and edge cases, card fidelity and visuals, resources and docs accuracy): all three returned clean. The commit followed this batch.

## Limitations

- The rulebooks contain egg and squid art only as small menu-tile icons (about 100 by 70 source pixels). The egg and squid shapes and expressions are therefore interpreted from those icons. The salmon was matched against the full card.
- The wooden geta seen under each card is not part of the recipe. The scene supplies the trays and plates, and the footprint must stay compatible with them.
- The menu icon atlas is not regenerated here. The parent regenerates it after integration.
