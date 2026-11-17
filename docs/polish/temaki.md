# Temaki polish

Scope: `src/client/food-assets/temaki.ts` (exported recipe `temaki` kept), evidence under `evidence/polish/temaki/`, and this note. No shared file (food-core, registry, scene, UI, icon atlas, package or config) was touched. Temaki has no variants in `src/game/catalog.ts`, so the single recipe covers the whole family; there are no fruit icons or roll counts to show.

## Reference

The official crop `public/assets/reference/temaki.png` (card guide, page 5 of `references/official-rules.pdf`; rules text on pages describing Temaki: "a roll that's big enough to fit in your hand", most +4, fewest -4) shows a chunky black nori cone standing in a small orange wooden table. Its pointed tip pokes out under the tabletop between the two front legs. The nori rises behind the filling to a pointed, egg-shaped flap. A heap of rice fills the opening and spills over the front lip, topped (left to right) by a pink-red tuna chunk, a striped orange salmon chunk and a lime lettuce leaf that sticks out past the right edge, with pale cucumber batons behind them. The face is low on the nori: a dark red open left eye, a dark red "<" winking right eye, small violet cheek dots, and a wide D-shaped open mouth with a white teeth band, a red interior and an orange tongue.

## Before

The previous model was a narrow, open ice-cream-style cone tilted forward over a plain pale board, about 1.14 units tall. It had salmon, cucumber, a flat back leaf and orange tobiko roe (not on the card), no tuna, no stand legs, and a generic happy face with white eye rims. 13 draw calls at high detail and 12 at low.

## After

- Nori: a closed sheet built from a monotone-cubic profile, so the outer cone, a visible inner wall above the rice and the cut rim are one watertight mesh with analytic normals and no lighting seam. The cut is low at the front lip and rises around the back into the card's pointed flap. The near-black nori texture is dish-owned (`tex:temaki-nori`) and tiles without seams.
- Stand: the card's wooden table, a beveled rounded tabletop with planks running left to right, a hole matched to the cone where it leaves the underside, and four chunky legs with rounded feet. The legs are a little taller than a literal reading of the card so the black cone tip stays visible under the tabletop from the game's 20-35 degree seated views; every height above the table is expressed relative to the tabletop. A dish-owned plank texture (`tex:temaki-stand`) uses a custom extrude UV generator so plank seams never land on the slab edges, and the legs sample a single board so their grain runs lengthwise.
- Filling: lumpy instanced-grain rice tilted with the cut and spilling over the front lip, a tuna chunk (shared core tuna material), a salmon chunk tinted to the card's saturated orange (`temaki-salmon`, reusing the core salmon stripe map), three cucumber batons with pale flesh ends and green skin, and a serrated, ruffled lime leaf with a paler midrib. The roe was removed because the card has none.
- Face: card expression rebuilt as decals bent onto the curved cone (tessellated so their interiors follow the surface rather than sinking under it): domed open left eye, "<" winking right eye, violet cheek dots (high detail only), and the D-shaped mouth with teeth band, red interior and orange tongue. All face parts share one vertex-coloured, shadowless material.
- Size: footprint x -0.42..0.42, z -0.25..0.29, height 0.875 (was x -0.31..0.31, z -0.23..0.55, height 1.14). Its half-diagonal is 0.45 at the hand plate's 0.92 food scale, inside the plate radius of about 0.54, and its width matches the other dishes.
- Cost: high detail 9 draw calls (one per material, after `compact`), about 36k triangles including 567 instanced grains; low detail 8 draw calls and about 6k triangles (was about 5.8k). Geometry is built once per detail level and cached by the registry; nothing is allocated or mutated per frame. Dish-owned material and texture keys all include `temaki`.

## Evidence

- `evidence/polish/temaki/before-views.png`, `after-views.png`: the same harness for both versions. High and low detail at front, card angle (30 degrees), oblique (the icon-atlas direction), side, back and top, then high-detail close-ups of the face, the filling and the back flap, then table-scale thumbnails.
- `evidence/polish/temaki/before-scene.png`, `after-scene.png`: the real `SushiScene` with temaki in the own hand tray, the own plate and an opponent plate, beside maki, nigiri, onigiri and pudding.
- `evidence/polish/temaki/card-comparison.png`: the official crop beside the before and after card-angle renders, plus before and after crops of the real scene at table scale.
- Reproduce with the Vite dev server from the repository root (`vite --port <port>`): open `/evidence/polish/temaki/harness.html` at 1860x980 and `/evidence/polish/temaki/scene.html` at 1440x900, then run `python3 -I compose-comparison.py` in the evidence directory. The before images were made by temporarily checking out the previous recipe.

## Checks

- `pnpm check` (tsc --noEmit): clean.
- Browser renders in an isolated task-browser context: harness (both detail levels, six views, close-ups and table scale) and the real scene. Inspected front, side, oblique, back, top and underside views for floating parts, intersections and missing faces. Rice grains originally poked through the back wall; the rice is now inset at the sides and back so grains stay inside the nori. The mouth originally rendered as an outline because its untessellated triangles cut under the curved surface; decals are now tessellated before wrapping.
- The harness card-angle cell uses a close perspective camera, so it shows only a sliver of the cone tip; the scene views, where the camera is farther away, show the full black triangle under both the hand-tray and plate stands.
- `scene.html` reports `settled: false` in this environment because the scene does not go idle within its 20-second wait; the scene screenshots are taken after that wait, once the trays and plates have finished moving.
- `scripts/verify-scene-browser.js` does not build temaki. In this environment it timed out at a 20-second idle wait both with this recipe and with the previous recipe checked out, so the timeout is independent of this change (the scene settles slowly under the task browser's renderer).
- Rules and room suites were not rerun: this is an isolated visual recipe with no rules, network or UI code.

## Review

Reviews use three independent Codex reviewers (gpt-6.1-sol, xhigh reasoning) per batch, each with a different angle: geometry and code correctness; card fidelity and visual quality; resource ownership, performance, scope and evidence.

- Batch 1: correctness CLEAN, resources CLEAN. The fidelity reviewer found that the tabletop hid the cone tip at the card angle and in the seated view, removing the card's black triangle between the legs. Fixed by raising the slab underside from 0.19 to 0.25, slimming the slab from 0.09 to 0.075, lowering the tip to 0.03 and rebasing all heights on the tabletop. Evidence was regenerated.
- Batch 2 (fresh reviewers on the fixed change): correctness CLEAN, fidelity CLEAN, resources CLEAN.

## Limitations

- The card's eyes are very dark red on black. They were brightened and enlarged slightly so they read at table scale, but they remain subtle by design; the mouth carries the expression at a distance.
- In the six-card hand tray the temaki in the back row is partly hidden behind the one in front, as the taller previous model was. Tray layout belongs to the scene and is out of scope.
- The shared icon atlas still shows the previous model until the parent regenerates it.
