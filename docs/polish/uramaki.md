# Uramaki asset polish

Recipe: `src/client/food-assets/uramaki.ts` (exported name `uramaki` unchanged). Evidence: `evidence/polish/uramaki/`.

## Card reference

The official crop `public/assets/reference/uramaki.png`, the larger uramaki card printed on page 9 of `references/official-rules.pdf` (Card Guide, ROLLS column, saved as `official-card-pdf.png`) and the "No, uramaki!" illustration on the same page (face detail in `official-face-zoom.png`) show:

- One tall inside-out roll, about 1.5 times as tall as its radius, with a lumpy cream rice coat and a softly rounded top edge.
- A cut top with a thin outer rice band, two dark nori rings (an outer ring and an inner ring that hugs the filling, joined where they meet at the right back) and a filling of pink tuna at the back, orange salmon with pale stripes on the right, a pale green avocado piece with a dark green skin at the front left, and a golden oval piece at the front.
- A face across the front of the rice: squeezed "> <" eyes in dark maroon, thin smile-arc brows with the inner ends higher, a wide open grin with a straight top edge, a red mouth and an orange tongue, pink blush on both cheeks with three dark ticks, and a small white glint at the outer edge of each blush.
- The roll stands on a slatted wooden geta: a raised frame around horizontal slats, a round bar under the front and back edges with rounded ends that stick out at the sides, and two round feet whose ends show at the front. The icons at the top of the card give the roll count (3, 4 or 5).

## Visual changes

Before, the dish was three to five generic rice cylinders covered in coarse instanced grains with orange tobiko and sesame dots, a flat nori ring, three box-shaped fillings, generic black eyes, and no board. The current version:

- Builds each roll as one seeded lathe at card proportions (unit radius 0.2, height 0.3): a small foot fillet, a slight barrel, a rounded top edge, a flat cut top and a short wall down into the filling hole. Clumpy lumps come from two noise octaves and vary per roll. The rice uses a dish-owned material (`uramaki-rice`) with a tileable painted grain map, a matching bump map and vertex shading that darkens the foot and the hollows between clumps. Arc-length UVs keep the grain size constant over the side and top.
- Replaces instanced grains with this textured coat. The card shows soft, fine rice rather than separate grains, and instanced grains would poke through the face decals. A smooth window on the front of each roll (no lumps) lets the face decals lie flush, while the silhouette, back and top edge stay lumpy.
- Models the card's nori as a thin dark ribbon (`uramaki-nori`) with an outer ring, an inner ring around the filling and one crossing at the right back. The ribbon top stands 0.0025 above the flat cut face and its walls sink into the rice, so the line reads crisply from above without floating at low angles.
- Models the filling as bevelled pie pieces at staggered heights in one vertex-coloured material (`uramaki-filling`): tuna, salmon with three pale stripes, avocado with a separate dark green skin band, and a domed golden oval on top. Each piece has a lighter top and deeper sides.
- Replaces the generic face with a dish-specific card face, drawn flat in arc length and height and bent exactly onto the rice coat: chevron eyes, tapered smile-arc brows, a mouth built from three layers (dark outline, red mouth with a darker top, orange tongue), soft radial blush with three ticks, and a white glint. All face parts share one vertex-coloured, non-shadow-casting material (`uramaki-face`).
- Adds the card's geta (`uramaki-wood`, a tileable grain texture times per-piece vertex colours): two round feet along z whose ends show at the front, two round bars along x with rounded ends that stick out at the sides, a slab, a raised frame and ten slats.
- Variants: 3 icons give three rolls (scale 0.85, one front, two back turned outward by 0.35 rad), 4 icons give four rolls (scale 0.775, two front, two wider back rolls turned outward by 0.5 rad), 5 icons give five rolls (scale 0.65, two front, three back in the gaps, outer back rolls turned outward by 0.3 rad). Back rolls stand in the gaps or turn outward so their faces show past the front row from the table camera. Every scaled roll, including barrel and lumps, stays inside the raised frame with at least 0.009 between rolls. Unknown or missing variants fall back to three rolls, which matches the previous behaviour.

## Contract and resources

- Centre at x = z = 0, base at y = 0, faces toward +z. All variants measure 0.98 by 0.78 in plan (rail ends and feet). Heights: 0.402 (three rolls), 0.378 (four), 0.337 (five), the same at both detail levels. The previous model spanned up to 1.11 by 0.90 and had sprinkles 0.033 below the base. The new footprint fits inside the 1.05 by 1.0 by 0.62 dish pick proxy.
- In the hand tray the board rests on the scene's small round plate. The feet reach a radius of about 0.48 at floor level and the rails and slab are raised, so the slab corners and rail ends pass over the plate rim. The undersides of the foot ends and rail ends can touch the plate's rising rim by about 0.005 dish units (about 0.002 world units at hand scale), which is not visible at table scale.
- Material and texture keys are prefixed `uramaki` (`uramaki-rice`, `uramaki-nori`, `uramaki-filling`, `uramaki-face`, `uramaki-wood`, `tex:uramaki-rice`, `tex:uramaki-rice-bump`, `tex:uramaki-wood`). No shared core material is used.
- Every variant compacts to 5 draws at both detail levels (rice, nori, filling, face, wood). The old model compacted to 18 to 22 draws.
- Triangles: high 24.3k, 31.5k and 38.7k; low 5.9k, 7.6k and 9.3k. The old high model had 18.3k to 30.7k triangles plus 1,953 to 3,255 instanced grains of 48 triangles each. Low detail drops sub-pixel extras (cheek ticks and glints, the mouth outline, salmon stripes and bevels) and uses plain boxes for the board.
- Tessellation per detail level lives in one typed table (`DETAIL`). Decal triangles are tessellated so the longest bent edge is 0.025 (high) or 0.036 (low) in roll units, which sags at most 0.0004 or 0.0008 below its chord. That is less than the smallest decal lift (0.001) and the gap between stacked mouth layers, so no decal sinks into the rice or into the layer beneath.
- Templates are built once per variant and detail. The nori, filling and face geometry are built once per template and shared by all rolls before `compact` merges them; merged parts are disposed right after merging. No geometry or material is allocated or mutated per frame.

## Checks

- `pnpm check` (tsc --noEmit): pass.
- Task-owned Vite harness (`tmp/uramaki-harness/`, gitignored, not committed) rendering only `createFood('uramaki', ...)` with neutral lighting beside the official crop: front, oblique, side, back, top, table-angle and near-horizontal views for variants 3, 4 and 5 at high and low detail (`after-high.png`, `after-low.png`), close-ups (`after-closeup.png`) and a face macro (`after-macro.png`, variant 3 and no variant). These views found and fixed two defects during development: the nori ribbon's top faced down and was culled, and a raised, noisy cut face hid parts of the nori line. No floating parts, intersecting surfaces or missing faces remain in the final views.
- Resource check in the harness: for variants undefined, 3, 4, 5 and 7 at both detail levels, clones (also through the key `' URAMAKI '`) share geometry, positions and normals contain no NaN, every material is `uramaki-*`, the face material casts no shadow, and every bounding box stays within the footprint and pick proxy. The same results hold after `disposeFoodResources()` and a full rebuild. The maximum bent decal edge was measured on the compacted face mesh.
- Actual table scale in `SushiScene` (task-owned scene harness): uramaki 3, 4 and 5 in the hand tray on the scene's small plates next to maki and nigiri, and on the own played plate, with two and six seats (`after-table-6p.png`, `after-table-zoom.png`). In the six-seat game the low-detail opponent plates still read as rolls with faces on boards (`after-table-6p-opponent-zoom.png`). The idle hero platter was also checked (`after-idle.png`).
- Scene lifecycle with uramaki: three rounds of clearing the table, dealing a hand of uramaki 3, 4 and 5, and playing uramaki 4 to the plate. The chopsticks transfer ran each round, the card landed on the own plate, renderer geometry and texture counts stayed at 256 and 22 across rounds, and the console had no errors or warnings.
- `comparison.png` puts the official crop and the rules PDF card beside the rendered face, oblique and top views of variant 3. `before-high.png`, `before-low.png` and `before-closeup.png` show the previous model with the same harness.
- Rules and room suites were not rerun because only an isolated visual recipe changed.

## Review

Independent Codex reviewers (gpt-6.1-sol, xhigh effort) reviewed the uncommitted diff in batches of three, each with a different focus: geometry correctness and resources; card fidelity and visuals; maintainability, contract and tests.

- Batch 1: all three clean. The commit followed this batch; only this review note was added afterwards.

## Limitations

- The scene still puts every hand dish on its own small round plate, so the rectangular geta sits on a round plate in the hand tray and its rail ends overhang the plate. The maki plate, temaki stand and pudding dish behave the same way. Removing the scene plate is outside this task.
- From a straight front view, the four-roll variant hides most of the back rolls' faces behind the front pair; the elevated table and tray cameras show them. The five-roll variant shows the centre back face only between the front rolls.
- The rice is a textured, bump-mapped coat instead of instanced grains, so at extreme close range it reads as painted grains rather than separate grains, like the card art.
- The white cheek glints are small and low in contrast on the cream rice, as on the card.
- The shared icon atlas was not regenerated. The parent regenerates it after integration.
