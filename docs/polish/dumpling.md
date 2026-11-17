# Dumpling asset polish

Recipe: `src/client/food-assets/dumpling.ts` (exported name `dumpling` unchanged). Evidence: `evidence/polish/dumpling/`.

## Card reference

The official crop `public/assets/reference/dumpling.png`, the larger dumpling card printed on page 10 of `references/official-rules.pdf` (Appetizers guide, saved as `official-card-pdf.png` from the embedded card image) and the small icon in the card's top corner show:

- One plump pan-fried gyoza with a half-moon silhouette. The crest along the top has about six rounded pleat lobes with short fold lines running down from the valleys between them. The left end is round, and the right end has a small pointed ear that droops a little. The whole dumpling sits at a jaunty angle, its right side lower.
- Cream skin with soft highlights on the pleats, and a strong orange fried glow on the lower belly that fades to cream about halfway up.
- A blissful face that tilts with the body: closed smile-arc eyes in dark maroon (the left eye nearly level with its outer end turned up, the right eye drooping outward), a small open mouth between the eyes with a nearly straight top edge, a red upper part and an orange tongue, pink blush on both cheeks with three dark slanted ticks, and a small white glint above the right blush.
- A smooth lime-green leaf with pointed tips under the dumpling. Its left tip sticks out to the front left, a sliver shows in front of the belly, and its right tip curls up behind the dumpling's right side.
- A square red lacquer tray with a raised rim. The card has no variants (the catalog entry has no `variants`).

## Visual changes

Before, the dish was a generic bun (a squashed sphere with shallow ripples on top), a wavy, flat lettuce disc that stuck out on every side, a thin red rounded slab and the shared generic face (open arc eyes, small pink blush, and a mouth that ended up inside the body). The current version:

- Builds the gyoza as one welded grid over a unit sphere with its poles on the x axis (the dumpling's ends). A single mapping (`sampleBody`) squashes the lower half, narrows the upper half toward a ridge, adds a soft fin along the crest arc with six scalloped pleat lobes, small fold creases that run down and slightly sideways from each valley, a small left ear and a larger drooping right ear, a slight crescent bend (the ends curve back) and a slight backward lean, so the face looks up toward the table camera. The left side stands a little taller than the right, which gives the card's jaunty pose without tilting the flat bottom off the leaf.
- Paints the skin with vertex colours: cream, lighter pleat tops, tan creases, the card's orange fried glow (a deeper orange core at the lower centre that fades out about halfway up), and soft pink blush on both cheeks. The blush is part of the skin colour, so it has no visible edge. The skin uses a dish-owned physical material (`dumpling-skin`) with soft sheen and a light clearcoat.
- Replaces the generic face with a card face drawn in a face plane and projected onto the belly along the card's viewing direction (from the front, slightly above). Each decal vertex is solved on the analytic body surface with a warm-started Newton solve, then lifted along the surface normal by 0.0014 to 0.0034. The face tilts clockwise by 0.18 rad like the card: closed smile-arc eyes as tapered strokes (the left eye reads level, the right eye droops), a three-layer mouth (dark outline, red upper part, orange tongue in the lower 62 percent), three slanted ticks on each cheek and a white glint above the right blush. All face parts share one vertex-coloured, non-shadow-casting material (`dumpling-face`).
- Replaces the lettuce disc with the card's smooth lime leaf (`dumpling-leaf`, double-sided, vertex-coloured): pointed tips, a lighter midrib, gently raised edges, its left tip toward the front left, a sliver showing in front of the belly, and its right tip curling up 0.17 behind the dumpling. The cross-leaf height offsets (raised edges, midrib, small wave) fade out with the leaf width, so each tip closes to a single point.
- Replaces the slab with a square red lacquer tray (`dumpling-tray`): a bevelled rim ring that forms the outer wall and the raised border, around a flat floor slab tucked under it. Vertex colours make the rim top brighter, the floor a little deeper and the outer wall darker toward the bottom.

## Contract and resources

- Centre at x = z = 0, base at y = 0, face toward +z. The model spans 0.84 by 0.72 in plan (the tray) and 0.466 high, at both detail levels. The previous model spanned 0.86 by 0.65 and 0.474 high. The tray's rounded corners reach a radius of 0.5225 from the centre, inside the previous corner radius of 0.526, so the dish fits the scene's small hand plates and the 1.05 by 0.62 by 1.0 dish pick proxy as before.
- Every variant value (none, 1 and 7 were checked) builds the same model, because the card has no variants.
- Material keys are prefixed `dumpling` (`dumpling-skin`, `dumpling-face`, `dumpling-leaf`, `dumpling-tray`). No textures and no shared core materials are used.
- Every template compacts to 4 draws at both detail levels (the old model compacted to 7). Triangles: high 18.8k, low 4.7k (the old model had 4.8k at both levels).
- Tessellation per detail level lives in one typed table (`DETAIL`). Low detail uses a coarser body grid, leaf and tray, larger decal triangles, and drops sub-pixel extras (the mouth outline, cheek ticks and glint); the blush stays as part of the skin colour.
- Templates are built once per detail level by `createFood`. The recipe allocates nothing per frame and does not mutate shared resources. In the harness on this shared machine, a warm high-detail build took about 70 to 90 ms (about 150 ms on the first, cold build) and a low-detail build about 20 ms.

## Checks

- `pnpm check` (tsc --noEmit): pass.
- Task-owned Vite harness (`tmp/dumpling-harness/`, gitignored, not committed) rendering only `createFood('dumpling')` with neutral lighting next to the official crop: front, card-angle, oblique, side, back, top, near-horizontal, table-angle and underside views at high and low detail (`after-high.png`, `after-low.png`), and face, oblique face and crest close-ups (`after-closeup.png`). These views were used to tune proportions, face size and position, glow strength and gloss against the card. No floating parts, missing faces or stray intersections remain in the final views.
- Resource check in the harness: for variants none, 1 and 7 at both detail levels, clones (also through the key `' DUMPLING '`) share geometry and materials, positions and normals contain no NaN, every material is `dumpling-*`, the face material casts no shadow, and bounding boxes match the numbers above.
- Leaf tip check in the harness: at both detail levels, all vertices of the first and last leaf rows coincide (spread 0), so the tips are points rather than short vertical seams.
- Contact check in the harness (ray parity against a double-sided copy of the compacted meshes): no leaf vertex is inside the tray, and the leaf stays at least 0.0063 above it. The only leaf vertices inside the skin lie within 0.004 of the leaf's base height, under the dumpling's flat bottom, which is sunk 0.0045 below the leaf so the contact reads as resting on the leaf without a gap. The skin's lowest point (0.0355) stays above the tray floor (0.034).
- Actual table scale in `SushiScene` (task-owned scene harness): two dumplings and uramaki on the own played plate, and two dumplings next to nigiri, tempura and maki in the hand tray, with two and six seats (`after-table.png`, `after-table-zoom.png`, `after-table-6p.png`, `after-table-6p-opponent-zoom.png`). The face, orange glow, leaf and tray read clearly at table scale. On the far low-detail opponent plates the dumplings still read as cream dumplings with an orange glow on red trays.
- Scene lifecycle with dumplings (reduced motion): three rounds of clearing the table, dealing `dumpling` and the `gyoza` alias, and playing the dumpling to the plate. The chopsticks transfer ran each round, the card landed on the own plate, renderer geometry and texture counts stayed at 234 and 23 across rounds, and the console had no errors or warnings.
- `comparison.png` puts the official crop, the rules PDF card, the card's face and the rendered card-angle and face views side by side. `before-high.png`, `before-closeup.png`, `before-table.png`, `before-table-zoom.png`, `before-table-6p.png` and `before-table-6p-opponent-zoom.png` show the previous model with the same harnesses.
- Rules and room suites were not rerun because only an isolated visual recipe changed.

## Review

Independent Codex reviewers (gpt-6.1-sol, xhigh effort) reviewed the uncommitted diff in batches of three, each with a different focus: geometry correctness and resources; card fidelity and visuals; contract, documentation and maintainability.

- Batch 1: card fidelity and contract reviewers clean. The geometry reviewer found that the leaf's cross-leaf height offsets stayed non-zero where its width reached zero, so each tip ended in a short vertical seam with conflicting normals. Fixed by fading those offsets with the width; the tip check, contact check, renders, table shots and lifecycle were rerun.
- Batch 2 (fresh reviewers, same three focuses): all three clean. The commit followed this batch; only this review note was added afterwards.

## Limitations

- The scene still puts every hand dish on its own small round plate, so the square tray sits on a round plate in the hand tray and its corners pass over the plate rim. Other dishes with boards or stands behave the same way. Removing the scene plate is outside this task.
- Seen exactly from the side, the crest fin reads as a narrow point. The card shows only the front, and the table cameras never look along the dumpling's length.
- The blush is part of the skin's vertex colours, so its softness depends on the body grid. At low detail it becomes a broader pink patch, which is not noticeable at the distance where low detail is used.
- The shared icon atlas was not regenerated. The parent regenerates it after integration.
