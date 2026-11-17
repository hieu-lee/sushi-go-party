# Maki roll asset polish

Recipe: `src/client/food-assets/maki-roll.ts` (exported name `makiRoll` unchanged). Evidence: `evidence/polish/maki-roll/`.

## Card reference

The official crop `public/assets/reference/maki-roll.png` and the larger maki card printed on page 5 of `references/official-rules.pdf` (MAKI ROLLS section, rendered at 900 dpi for the face detail in `official-card-face-zoom.png`) show:

- A squat roll, about 0.6 times as tall as it is wide, wrapped in near-black nori with a soft sheen.
- A thick, lumpy cream rice ring with a slightly bulging edge, a clean thin nori rim, and a filling about 0.36 to 0.4 of the roll diameter: a dark orange piece, a lighter orange piece and a lime cucumber wedge pointing to the back.
- A face in the upper middle of the nori: small glowing lime eyes with white cores, faint indigo cheek dots outside the eyes, and a wide open grin with a white upper tooth row, two small fangs and a red tongue.
- The hero roll sits on a flat golden-yellow conveyor plate with a lighter rolled rim. The maki icons at the top of the card give the roll count (1, 2 or 3).

## Visual changes

Before, the dish was one to three tall rolls with green-speckled nori, salmon, tuna and pale cucumber fillings, generic big black eyes on white sclera, and no plate. The current version:

- Rebuilds the roll at card proportions (unit radius 0.3, nori height 0.33) as a lathe with a filleted base and a thin rolled nori lip. A dish-owned nori material (`maki-roll-nori`, texture `tex:maki-roll-nori`) is near-black with faint fibres, light clearcoat and sheen, so the cylinder still reads under scene lighting.
- Replaces the flat rice disc with a domed, clumpy rice top (noise-displaced lathe, seeded per roll) that tucks under the nori lip and forms a steep crater around the filling. Instanced grains come from the shared `Builder.rice`. The crater slope is below the grain normal threshold, so grains keep clear of the filling.
- Models the card filling as three pie-slice extrusions (dark orange, light orange, lime cucumber wedge at the back) with staggered heights, so no top faces are coplanar.
- Replaces the generic face with a dish-specific card face bent exactly onto the nori cylinder: lime eye discs with white cores, indigo cheek dots, and a mouth built from three layers (dark cavity, white teeth with two fangs, red tongue). The decals are tessellated before wrapping, so wide flat triangles cannot sink behind the layer beneath. An earlier untessellated mouth showed the cavity through the teeth and tongue in close-ups.
- Adds the card's golden conveyor plate (radius 0.49, vertex-coloured lathe: darker underside and foot, saturated floor, lighter rolled rim).
- Variants: 1 icon gives one hero roll (scale 1.1), 2 icons give two rolls side by side (scale 0.72, slight inward turn), 3 icons give one front roll and two back rolls that turn outward so their faces peek past the front roll (scale 0.67). Every roll stays on the plate's flat floor (radius 0.44). Unknown or missing variants fall back to one roll, which matches the previous behaviour and the menu icon.

## Contract and resources

- Centre at x = z = 0, base at y = 0, faces toward +z. All variants measure 0.984 by 0.984 in plan. Heights: 0.454 (one roll), 0.321 (two), 0.302 (three); low detail is slightly lower because it has no grains. The previous model spanned up to 1.09 by 0.84. The new footprint fits inside the 1.05 by 1.0 by 0.62 dish pick proxy.
- Material and texture keys are prefixed `maki-roll` (nori, plate, filling, eye, cheek, tongue). Shared core materials are reused for rice core, grains, low-detail rice, teeth and eye cores (`face-sclera`), and the mouth cavity (`face-mouth`).
- One rice body and one grain instance set serve the whole plate, so each variant compacts to 10 draws at high detail (9 at low): plate, nori, filling, eye, sclera, cheek, mouth, tongue, rice core and grains. The old model compacted to 9 to 15 draws.
- Triangles, excluding instanced grains: high 8.3k, 14.7k and 21.0k; low 2.8k, 4.6k and 6.5k (old low 1.8k to 4.3k; the plate accounts for most of the increase). Grains: 555, 476 and 621 instances. Templates are built once per variant and detail. No geometry or material is allocated or mutated per frame.
- Geometry built during a template build is consumed by `compact`. Decal and rice parts merged inside the recipe are disposed right after merging.

## Checks

- `pnpm check` (tsc --noEmit): pass.
- Task-owned Vite harness (`tmp/maki-harness/`, gitignored, not committed) rendering only `createFood('maki-roll', ...)` with neutral lighting beside the official crop: front, side, back, top, oblique and table-angle views for variants 1, 2 and 3 at high and low detail, plus close-ups and a macro of the face. No floating parts, intersecting surfaces or missing faces were found. The mouth layering defect described above was found and fixed this way.
- Resource check in the harness: for variants undefined, 1, 2, 3 and 7 at both detail levels (also through the `maki` alias), clones share geometry, positions contain no NaN, every material is `maki-roll-*` or one of the listed shared core materials, and every bounding box stays within the footprint and pick proxy. The same holds after `disposeFoodResources()` and a full rebuild.
- Actual table scale in `SushiScene`: maki 1, 2 and 3 in the hand tray (on the scene's small plates) and on the own played plate, with two and six seats. In the six-seat game, the low-detail opponent plates still read as maki with faces and plates. The idle hero platter was also checked. `after-icons.png` shows the shared menu-icon renderer (`scripts/render-menu-icons.js`) output cells for atlas entries 4 to 7: maki-roll with no variant, then variants 1, 2 and 3.
- `scripts/verify-scene-browser.js` lifecycle check: all five checks pass at a 640 by 400 viewport. At 1500 by 900 its 20-second settle timeout expired because this machine's integrated GPU renders that viewport at about 7 frames per second. The scene itself is not in this task's scope.
- Rules and room suites were not rerun because only an isolated visual recipe changed.

## Review

Independent Codex reviewers (gpt-6.1-sol, xhigh effort) reviewed the uncommitted diff in batches of three. Each reviewer had a different focus: geometry correctness and resources; card fidelity and visuals; maintainability, contract and tests.

- Batch 1: correctness was clean and maintainability was clean. The fidelity reviewer found that `after-icons.png` showed uramaki cells instead of the maki 2 and 3 icons, because the crop used the wrong atlas cells. The icons were re-rendered, the evidence was replaced, and this document now names the cells.
- Batch 2 (fresh reviewers): all three clean. The commit followed this batch.

## Limitations

- The card shows the plate under the roll, so the recipe includes it. In the hand tray, the scene still puts every dish on its own small white plate, so maki shows a yellow plate on the white plate there. The temaki stand and pudding dish behave the same way. Removing the scene plate is outside this task.
- Grain size and colour come from the shared rice helper. On the smaller rolls in variants 2 and 3, grains read slightly coarser than the card's fine rice texture.
- With three rolls, the back rolls' faces are only partly visible from the low seated camera. All three fillings and rice tops are visible, so the count still reads.
- The shared icon atlas was not regenerated. The parent regenerates it after integration.
