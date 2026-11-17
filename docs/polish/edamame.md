# Edamame asset polish

Recipe: `src/client/food-assets/edamame.ts` (exported name `edamame` unchanged). Evidence: `evidence/polish/edamame/`.

## Card reference

The official crop `public/assets/reference/edamame.png`, the edamame card printed on page 6 of `references/official-rules.pdf` (Appetizers guide, rendered at 600 dpi as `official-card-pdf.png`, with the pod and plate enlarged in `official-card-pdf-zoom.png`) and the small icon in the card's top corner show:

- One glossy, vivid chartreuse pod lying across a round red plate. The pod is longer than the plate is wide (about 1.3 times), so both ends reach past the rim.
- The pod's upper shell swells into three round humps, one per bean, with shallow valleys between them. The left end has a short pointed tip at mid height, pointing left. The right end narrows into a longer pointed tail that runs to the right and a little down. The right hump is a little smaller and lower than the other two.
- Under the shell's front edge, the three beans peek out as lighter, yellower lobes with a scalloped lower outline and a deep green rim underneath. The shell overhangs them like a hood.
- Each of the two left beans has a face: round dark maroon dot eyes just under the shell edge, a small white glint beside each eye on the outer side, a wide pink smile, and below each eye an amber cheek glow with a brown mark that has dark ticks in it. The faces tilt slightly clockwise with the pod. The right bean sits lower, so the shell covers its eyes; only its pink smile and its two cheek marks show.
- The plate is plain red with a thin pink rim line. The card has no variants (the catalog entry has no `variants`), and edamame is a 3 to 8 player card.

## Visual changes

Before, the dish was two generic pods (three merged spheres each, with a cone tip, salt flakes and the shared generic face on one pod) on an ivory oval plate. The current version:

- Builds the shell as one welded grid along a spine: elliptical rings whose radius is a smooth maximum of three hump profiles (each longer toward its neighbours, so the valleys stay shallow), a short pointed left tip that rises a little and a longer right tail that droops. The spine bends back slightly at both ends, so the pod curves around the plate and the middle bean is closest to the viewer, as on the card. Vertex colours make the shell lime, lighter on top, deep green underneath and a little darker in the valleys and in the crease where the beans come out.
- Adds the three beans as exact ellipsoid lobes below and in front of the spine, turned to follow the bent spine. Each lobe pokes out under the shell's front edge, so the shell reads as a hood over the faces. Lobe vertex colours: light yellow lime, a deep green rim underneath, and an amber glow around each cheek. The right lobe sits lower, so its eye line is under the shell, as on the card.
- Draws the card faces as decals in each bean's face plane and projects them onto the lobe along the card's viewing direction (from the front, 25 degrees above). Because each lobe is an exact ellipsoid, every decal vertex is solved in closed form (a ray-ellipsoid quadratic), then lifted along the surface normal by 0.0012 to 0.0022 and given the analytic surface normal. The two left beans get dot eyes and white glints; all three get cheek marks with three dark ticks and the pink smile. Faces tilt clockwise by 0.12 and 0.07 rad on the left and middle bean, matching the card. All face parts share one vertex-coloured, non-shadow-casting material.
- Replaces the ivory oval plate with a round red plate (a lathe profile with a foot, a low outer wall, a rounded pink rim and a flat floor). Each profile point carries a tone (foot, wall, rim, inner wall, floor), so the pink rim band has crisp edges.
- Removes the salt flakes and the second pod, which are not on the card.

## Contract and resources

- Centre at x = z = 0, base at y = 0, faces toward +z. The model spans 1.01 (the pod tips, x from -0.505 to 0.505) by 0.82 (the plate, z from -0.41 to 0.41) and 0.323 high (0.321 at low detail). The previous model spanned 1.0 by 0.8 and 0.289 high. It fits the scene's small hand plates and the 1.05 by 0.62 by 1.0 dish pick proxy as before.
- The pod rests on the plate: its lowest point (the shell under the middle bean) sinks 0.003 into the floor, and the outer beans rest just over the plate's rim and inner wall (0.0014 clearance on the left, 0.0035 on the right at high detail). No pod or face vertex lies deeper below the plate surface than that sink.
- Every variant value (none, 0, 1 and 7 were checked) builds the same model, because the card has no variants.
- Material keys are prefixed `edamame` (`edamame-pod`, `edamame-face`, `edamame-plate`). No textures and no shared core materials are used.
- Every template compacts to 3 draws at both detail levels (the old model compacted to 8). Triangles: high 21.5k, low 6.1k (the old model had 7.8k at both levels).
- Tessellation per detail level lives in one typed table (`DETAIL`). Low detail uses a coarser shell grid, lobes, plate and larger decal triangles, and drops sub-pixel extras (the eye glints and cheek ticks); its plain cheek marks take the darker tone the ticks give them from afar.
- The lobe frames (matrices, inverse, normal matrix and the view ray in lobe space) and the drop that rests the pod on the floor are computed once at module load and never mutated. Templates are built once per detail level by `createFood`. The recipe allocates nothing per frame and does not mutate shared resources. In the harness on this shared machine, a warm high-detail build took about 33 to 41 ms and a low-detail build about 6 to 12 ms.

## Checks

- `pnpm check` (tsc --noEmit): pass.
- Task-owned Vite harness `evidence/polish/edamame/harness.html` rendering only `createFood('edamame')` with neutral lighting next to the official crop: front, card-angle, oblique, side, back and top views at high and low detail, close-ups of the faces, the left tip and the right tail, and table-scale thumbnails (`before-harness.png`, `after-harness.png`).
- `evidence/polish/edamame/inspect.html` (high and low detail): left side, underside, low front, back-left oblique, a 50 degree table angle, the crease between shell and lobes, both tips over the rim, under the lobes and behind the pod (`after-inspect-high.png`, `after-inspect-low.png`). No floating parts, missing faces or stray intersections remain in these views. The same page reports the checks saved in `checks.json`: 3 draws, positions and normals without NaN, every material `edamame-*`, the face material casts no shadow, clones of every variant (also through the key `' EDAMAME '`) share geometry and materials and build the same model, the contact numbers above, and that none of the 2443 (high) or 555 (low) face-decal vertices is hidden behind the pod from the card angle or the 50 degree table angle.
- `evidence/polish/edamame/compare.html` puts the official crop and the rules PDF card next to the render from the card's angle, a face close-up and the low-detail model (`comparison.png`).
- Actual table scale in `SushiScene` (`evidence/polish/edamame/scene.html`): two edamame and salmon nigiri on the own played plate, two edamame in the hand tray, and opponent plates with edamame, with three and six seats (`after-table.png`, `after-table-zoom.png`, `after-table-6p.png`, `after-table-6p-opponent-zoom.png`, and the matching `before-*` files). The three faces, the red plate and the lime pod read clearly at table scale. On the far low-detail opponent plates the dish still reads as a lime pod on a red plate.
- Scene lifecycle (`evidence/polish/edamame/lifecycle.html`, reduced motion): `scripts/verify-scene-browser.js` passed all five checks, then three rounds of dealing four edamame, playing one to the own plate (the chopsticks transfer ran each round and the card landed on the own plate) next to two opponents with edamame, and clearing the table. After the first round, renderer memory stayed at 236 geometries and 25 textures live and 232 and 23 cleared, and the console had no errors or warnings.
- Rules and room suites were not rerun because only an isolated visual recipe changed.

## Review

Independent Codex reviewers (gpt-6.1-sol, xhigh effort) reviewed the uncommitted diff as one batch of three, each with a different focus: geometry correctness, resources and performance; card fidelity, visual quality and variants; contract compliance, maintainability, documentation accuracy and test gaps.

- Batch 1: all three clean. The commit followed this batch; only this review note was added afterwards.

## Limitations

- The card's chartreuse is close to the limit of what ACES tone mapping shows; under the neutral harness light the brightest parts of the pod read a little paler than the printed card. In the restaurant scene the pod reads as vivid lime.
- The scene still puts every hand dish on its own small round plate, so the red plate sits on a scene plate in the hand tray. Removing the scene plate is outside this task.
- The faces are projected along the card's viewing direction, so they look most natural from the front. From far to the side the outer cheek marks are foreshortened; the table cameras never look along the pod.
- The cheek glow is part of the lobe's vertex colours, so its softness depends on the lobe grid; at low detail it becomes a broader amber patch, which is not noticeable at the distance where low detail is used.
- The shared icon atlas was not regenerated. The parent regenerates it after integration.
