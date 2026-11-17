# Onigiri asset polish

Recipe: `src/client/food-assets/onigiri.ts` (exported name `onigiri` unchanged). Evidence: `evidence/polish/onigiri/`.

## Card reference

The official crop `public/assets/reference/onigiri.png`, the card printed on page 6 of `references/official-rules.pdf` (Appetizers guide, saved at 600 dpi as `official-card-pdf.png`) and the small icon in the card's top corner show one card, the rectangle onigiri:

- A soft rectangular rice block seen from the front right. The front face carries the face; the long right side is in shade and reads pale sage.
- A black nori sheet with a soft sheen. It covers the whole top, folds a little over the top edges with an uneven edge, runs down the front-right vertical edge as a strip that narrows to a point near the bottom, and lies under the block, where it peeks out at the front left.
- A happy face on the front: closed arch eyes in dark brown, a wide smile line with up-turned ends over a small red-orange tongue, and pink blush on both cheeks with three dark dots and a small white glint at the outer edge.
- A yellow takuan (pickled radish) slice standing at the block's right side. It is yellow in the middle and orange toward the rim, and it has a sleepy face: closed eyes with lash ticks, a small smile and red blush spots with white glints. Its face is tilted.
- A small mat of brown slats with lighter stripes and cream binding strings near both ends, under the block and the takuan.

The catalog has four onigiri variants (`ONIGIRI_SHAPES`: 0 circle, 1 triangle, 2 square, 3 rectangle), all worth the same and scored only by shape. The rules show only the rectangle card, so the circle, triangle and square keep the card's design (nori cap and fold, bottom sheet, face, takuan and mat) and change only the rice silhouette.

## Visual changes

Before, every shape was a flat extruded outline with a nori band around its lower half, instanced rice grains that poked through the nori and covered parts of the small generic face, a different generic expression per shape, a red bead on the circle, no takuan and no mat. The base dipped 0.024 below y = 0.

The new recipe:

- Builds the rice as one welded closed surface per shape. A front profile (a circle with a flat bottom, or a rounded triangle, square or rectangle) gets rounded front and back edges (radius 0.045), a slight pillow on the front and back faces and soft clumps (high detail only). The clumps fade out at the base, so the block rests flat, and around the face, so the face lies flush. Vertex colours tint the shaded sides pale sage, as on the card, and darken the base and a thin band just below the nori edge. A dish-owned tileable rice texture and matching bump map draw the card's rice clumps with faint outlines and small grains, so the old instanced grains are gone.
- Cuts the nori from the rice surface with a scalar coverage field: the cap over the top (it folds 0.04 onto the front and back, and down the sides from a per-shape height), joined with the strip down the front-right edge, which narrows toward the bottom. Each triangle is clipped along the field's zero line, so the edge follows the field instead of the mesh, and a little noise makes it look torn. The sheet sits 0.0045 above the rice, and a narrow skirt closes the cut edge down into the rice. A flat sheet under the rice peeks out mostly at the front left.
- Paints both faces into one dish-owned canvas atlas (rice face in the top half, takuan face in a quarter): tapered arch eyes, a smile line over a clipped tongue with a darker rim, soft blush with three dots and a glint. The rice face is a grid laid 0.0022 above the front face, using the same surface function as the rice vertices. The decal uses straight alpha over a faint white veil, so filtering draws no dark fringes around the soft blush.
- Adds the takuan as a lathed disc with rounded edges and vertex colours from yellow to orange, a deeper orange side band and a clearcoat. It turns toward the front right (the card's camera), leans back a little so its face looks up at the table camera, and its face is turned 0.42 rad like the card. Its position is solved from the rice silhouette so it clears the rice by 0.008, and its lowest vertex rests 0.0015 inside the mat top.
- Adds the bamboo mat: seven extruded slats with a light stripe along each top, darker edges and sides, small per-slat tint changes, and two cream strings that weave over every slat, wrap round the outer edge of the end slats and hide their open ends inside the slats.
- Shifts the rice left so the rice and takuan together are centred on the mat. All four shapes share the mat, takuan and face design, so they read as one character in four shapes.

## Contract and resources

- Centre at x = z = 0, base at y = 0, face toward +z. Every variant spans 0.88 by 0.50 to 0.51 in plan (the mat; the rectangle's takuan reaches z = 0.254) at both detail levels. Heights: circle 0.536, triangle 0.554, square 0.483, rectangle 0.358. The previous models spanned up to 0.88 by 0.35 and stood up to 0.66 high (circle), with the base at y = -0.024. The mat corners reach a radius of 0.508 from the centre, inside the dumpling tray's 0.5225, and the whole dish stays inside the scene's 1.05 by 0.62 by 1.0 dish pick proxy.
- Variant handling: 0 to 3 pick the catalog shape; a missing variant or any other value (checked: none, 7, -1) builds the circle, as before.
- Materials: `onigiri-rice`, `onigiri-nori`, `onigiri-face`, `onigiri-takuan` and `onigiri-bamboo`. Textures: `tex:onigiri-rice`, `tex:onigiri-rice-bump`, `tex:onigiri-nori` and `tex:onigiri-faces`, all through the shared `canvasTexture` cache. No shared core materials are used. The face material casts no shadow.
- Every template compacts to 5 draws at both detail levels (the old models compacted to 4 to 7). Triangles: high 23.6k to 24.4k, low 4.2k to 4.4k (the old models had 36k to 38k high and 3.6k to 5.8k low).
- Tessellation per detail level lives in one typed table (`DETAIL`); shape data lives in one table keyed by the catalog shape names (`SHAPES`). Low detail uses a coarser rice grid, no clumps, a coarser face grid, fewer takuan segments and coarser strings.
- Templates are built once per variant and detail level by `createFood`. The recipe allocates nothing per frame and does not mutate shared resources; the face atlas sets clamp wrapping once on its own texture before first use. The per-vertex noise is a small dish-local value noise, because the shared `noise3` costs about 1.5 µs per call; with it and a denser first grid, a high-detail build took about 180 ms. In the harness, a warm high-detail build now takes 25 to 65 ms and a low-detail build 6 to 12 ms; the first high-detail build in a fresh page takes about 100 to 120 ms (`model-stats.json`).

## Checks

- `pnpm check` (tsc --noEmit): pass.
- Task-owned Vite harness (`harness/` in the evidence folder). It renders `createFood('onigiri', v)` with the scene's light colours, intensities, environment and ACES exposure over a shadow-receiving ground. On the dev server, open `/evidence/polish/onigiri/harness/index.html` with `mode=views`, `extra`, `closeup`, `card` or `macro` and `detail=high` or `low`; `window.harness` exposes `stats()`, `timing()`, `clearance(key)` and `rebuild()`, and `scene.html?seats=2` or `6` builds the table scene. Views for all four shapes at high and low detail: front, card angle, front-left oblique, side, back oblique, top and seat (`after-high.png`, `after-low.png`), plus low front, underside, top and side (`after-extra-high.png`), face and card-angle close-ups (`after-closeup-high.png`, `after-closeup-low.png`), macros of the nori fold, nori cap edges, takuan contact, string wraps, bottom sheet and face (`after-macros-high.png`) and the card angle for every shape (`after-card-angle.png`). These views were used to tune proportions, face size and stroke weight, nori coverage and colours against the card. No floating parts, missing faces or stray intersections remain in the final views.
- Resource check in the harness for variants none, 0 to 3, 7 and -1 at both detail levels: clones (also through the key `' ONIGIRI '`) share geometry and materials, positions contain no NaN, every material is an `onigiri-*` key, and the bounds match the numbers above. A rebuild after `disposeFoodResources()` works (`model-stats.json`).
- Clearance check in the harness (`clearance.json`), against a double-sided copy of the compacted rice mesh at both detail levels: every rice-face decal vertex lies 0.0019 to 0.0024 above the rice; every sampled nori vertex lies exactly at the sheet offset (+0.0045) or the skirt bottom (-0.0015); no sampled takuan vertex is inside the rice; the rice base is at 0.0265, above the bottom sheet (0.0255) and the mat top (0.024); and the takuan's lowest point is at 0.0225, just inside the mat top.
- Actual table scale in `SushiScene` at 1600 by 900 (harness `scene.html`): all four shapes and uramaki on the own played plate, and all four shapes next to nigiri and tempura in the hand tray, with two and six seats (`after-table.png`, `after-table-6p.png`, `table-zoom-compare.png`, `table-6p-opponent-zoom.png`). The four shapes, the nori caps, the faces and the takuan read clearly at table scale. On the far low-detail opponent plates, the shapes still read as four distinct black-capped rice shapes with a yellow takuan on a mat.
- Scene lifecycle in a task-owned page at 640 by 400: `scripts/verify-scene-browser.js` passes all 5 checks (`verify-scene.json`), and an onigiri copy (`verify-scene-onigiri.js`, result `verify-scene-onigiri.json`) passes all 5 checks: it moves the rectangle from the hand to the plate, opens the dome, keeps the renderer geometry count at 248 across three matches with all four shapes in the hand and on the plate, and runs the 2-seat and 6-seat transfers with card id reuse. The console had no errors or warnings.
- `comparison.png` puts the official crop, the rules PDF card, the rendered rectangle at the card angle and its face side by side, with all four shapes at the card angle below. `before-high.png`, `before-low.png`, `before-closeup.png`, `before-table.png` and `before-table-6p.png` show the previous model in the same harnesses.
- Rules and room suites were not rerun because only an isolated visual recipe changed.

## Review

Independent Codex reviewers (gpt-6.1-sol, xhigh effort) reviewed the uncommitted diff, the evidence and this document in one batch of three, each with a different focus: geometry correctness and resources; card fidelity and visual quality; contract, maintainability, documentation accuracy and test gaps.

- Batch 1: all three clean. The commit followed this batch; only this review note was added afterwards.

## Limitations

- The rules show only the rectangle card. The circle, triangle and square are interpretations that keep the rectangle card's nori, face, takuan and mat; they are not copies of other official card art.
- The card's block is deeper than it is wide. The rectangle here is wider than deep (0.58 by 0.42), because the face must look toward +z and the dish must fit the existing plates and trays.
- The scene puts every hand dish on its own small round plate, so the mat's corners pass over the plate rim in the hand tray, as with other dishes that have boards or trays. Removing the scene plate is outside this task.
- The takuan's face is small at table scale and reads mainly as a yellow disc with blush, as on the card's corner icon.
- The shared icon atlas was not regenerated. The parent regenerates it after integration.
