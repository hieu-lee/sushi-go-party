# Miso soup polish

Scope: `src/client/food-assets/miso-soup.ts` (exported recipe `misoSoup`), evidence in `evidence/polish/miso-soup/`, and this note. No shared files changed. No textures were added under `public/assets/polish/`; the model uses vertex colours only.

## References used

- Official card crop `public/assets/reference/miso-soup.png`, plus a 900 dpi re-render of the same card frame from `references/official-rules.pdf`, page 6 (index 5). It is saved as `evidence/polish/miso-soup/official-card-900dpi.png`. The art area is cropped to `official-card-art.png`, and the dish alone to `official-card-dish.png`. The card is built from small rasters, so the re-render is sharper but holds no extra detail.
- Rules text (`references/official-rules.txt`): "MISO SOUP 3, must discard if any other miso soup is played in the same turn". `src/game/catalog.ts` has one miso soup card with no variants, so one model covers every card. Any variant number passed in builds the same model.

## What the card shows

A tall red lacquer soup bowl stands on a wide, round black saucer. The bowl has nearly straight, gently tapered sides, a rounded belly and a darker red foot. A thin bright red lip runs round the rim, and the inside is black. Brown miso fills it to a little below the rim. Three large pale pink tofu cubes float on it, one at the back and one on each side, with seven bright green scallion chips between and in front of them. There is no seaweed.

The bowl's face is a contented old man. He has thick dark closed-eye bars, a hot pink dot at the outer end of each eye, three short dark hatch marks below each dot on a slightly darker red cheek, long cream eyebrows that start just under the rim and sweep out and down the sides, and a long cream mustache. The mustache starts under the eyes near the middle, curves out across the belly and hangs down past the bottom of the bowl in front of the saucer.

## Visual changes

Before, a wide flared red bowl with no saucer held pale orange miso with white tofu dice, dark wakame and green onion rings. It had round white-rimmed happy eyes, a small open mouth with a tongue, and pink blush. There were no eyebrows or mustache.

Now:

- **Bowl.** A surface of revolution built from runs of profile points: an underside, a rounded foot ring, and an outer wall spline from the groove above the foot round the belly and up the tapered side to a half-round lip. The runs meet at hard edges, and normals inside a run follow the profile. Vertex colours give the card's red: a deep belly, a brighter band under the rim, a pink-red lip, a near-black red foot and two softly darker cheek patches. A separate black inner wall runs from the lip to below the broth. The bowl is 0.46 tall and sits 0.001 into the saucer floor.
- **Saucer.** A black lacquer saucer of radius 0.438 with a small foot ring, a sloped underside, a rounded edge, a low rim and a flat floor. It shares the satin black material with the inside of the bowl. That material is fairly rough, so the room environment does not turn the black into silver at grazing angles.
- **Broth.** A ring disc about 0.055 below the rim with a slight meniscus at the wall. Its edge reaches a little past the inner wall, so there is no gap. The colour is warm miso brown with soft lighter clouds and a darker edge. The material is glossy but has a low specular level, so it stays brown instead of turning pale.
- **Toppings.** Three rounded tofu blocks (about 0.12 wide) placed and turned as on the card, each tipped slightly and floating with its top 0.042 above the broth. They are pale pink on top, pinker on the sides and darker below the waterline. Seven scallion chips in the card's two greens float on the broth between and in front of the tofu.
- **Face.** Every face feature is a raised strand laid on the outer wall. A strand follows a path of angle, height and offset points. Its cross-section is an ellipse whose lower half is sunk into the wall, and each cross-section vertex is projected onto the curved wall, so the edges never stand proud of it. Eye bars and hatch marks are capsules, the pink dots are ovals, and the eyebrows and mustache are whiskers with a round root that taper to a sharp point. The eyebrow tips peel a little off the wall, as on the card where they stand just outside the bowl outline. Below the belly the mustache leaves the wall. It hangs down over a smooth near-vertical base and its tips rest on the saucer. The eyes rise slightly toward the middle, so they read level from the raised card and table views.
- Feature positions were measured from the card's front view and then tuned at the card angle. The left side is mirrored for the right.

## Coordinate contract and footprint

The model is centred at x = z = 0 with its base at y = 0, and the face looks toward +z. Bounds (`evidence/polish/miso-soup/model-stats.json`):

| | Before | After |
| --- | --- | --- |
| x and z half-extent | ±0.400 | ±0.438 |
| top y | 0.430 | 0.488 |

The saucer is wider than the old bowl. Its foot ring touches down between radius 0.295 and 0.316, so on the hand-tray plates (dish scale 0.92 on a plate scaled 1.75) it stands where the plate floor is still below the dish base. Its underside rises to 0.02 at radius 0.424, which clears the plate floor and its sloped rim. The new top, 0.488, is below eel (0.605) and sashimi (0.518) and stays inside the scene's pick proxy.

## Resources and performance

- Material keys carry the dish name: `miso-soup-bowl`, `miso-soup-black`, `miso-soup-broth`, `miso-soup-tofu`, `miso-soup-scallion`, `miso-soup-whisker`, `miso-soup-eye` and `miso-soup-dot`. No texture is used, and no shared food-core material is used or changed.
- `compact` merges the geometry by material into 8 draw calls at both detail levels (before: 11).
- Triangles: 21.0k on high detail and 5.4k on low detail (before: 4.5k at both levels). Opponent plates use low detail. Low detail uses fewer segments, rings and strand steps, plain boxes for the scallion chips, and skips the hatch marks.
- The layout is fixed data, not random, so every variant value and both detail levels share one layout. A wall radius table (481 plain numbers) is built on first use and kept; it holds no GPU resources.
- The recipe runs once per detail level. Clones share the merged geometry and materials, and no resource changes per frame. Cold rebuilds after `disposeFoodResources()` took 15 to 20 ms on high detail and 6 to 7 ms on low detail, after one slower first sample. In the same page, tofu took 37 to 64 ms and 7 to 11 ms, and nigiri took 12 to 28 ms and 6 to 11 ms (`model-stats.json`).

## Checks run

- `pnpm check` (`tsc --noEmit`): pass.
- Render harness `evidence/polish/miso-soup/harness.html` on the Vite dev server. It renders only `createFood('miso-soup')` with the scene's hemisphere, key, rim and fill lights, the scene's room environment intensity and ACES exposure, and a shadow-receiving ground. It shows front, card angle, oblique, both sides, back, back oblique, top, low front and underside views at high and low detail. It also has close-ups of the face, the face at an angle, the soup from above and from a low angle, both whisker sides, the mustache tips and the saucer and foot. Each view was checked for floating parts, intersecting surfaces and missing faces. A card mode renders the card angle beside the official art. Evidence: `before-views-high.png`, `before-views-low.png`, `before-macros-high.png`, `before-card-compare.png`, `after-views-high.png`, `after-views-low.png`, `after-macros-high.png`, `after-macros-low.png`, `after-card-compare.png`, `after-card-compare-low.png` and `official-comparison.png`.
- Geometry checks on the real merged meshes at both detail levels (`check.html`, result `check.json`). They cast rays against the real bowl, saucer and topping meshes.
  - Face strands: for every cross-section ring the check measures each vertex's distance from the bowl wall. On the eyes, hatch marks and dots every ring touches the wall, and both side edges of every ring lie 0.0005 to 0.0018 inside it (the low-detail bowl is coarser, so its strands sink deeper). On the eyebrows and mustache, edges stand off the wall only where the strand peels away (heights 0.13 to 0.20), and the rings there stay joined to the hugging part.
  - Mustache: the mustache rings below the belly keep at least 0.016 (high) and 0.030 (low) clear of the wall, so the hanging part never cuts into the bowl. The two tips touch the saucer, 0.0003 (high) and 0.0005 (low) into its surface.
  - Toppings: every tofu block and scallion chip crosses the broth surface. No vertex, edge midpoint or face centre of any piece lies inside another piece. All pieces stay within radius 0.237 of the axis, well inside the inner wall.
  - Broth: its edge (radius 0.319) lies between the inner wall (0.3145) and the outer wall (0.3365).
  - Variants: variant values none, 0, 1, 2 and 7 build identical geometry at both detail levels. Clones share geometry and materials, and no position is NaN.
- Actual table scale in a real `SushiScene` at 1600 by 900 (`scene.html`): miso soup in the hand tray, on the own plate and on opponent plates, with two and six seats. Evidence: `before-table.png`, `after-table.png`, `table-zoom-compare.png`, `before-table-6p.png`, `after-table-6p.png` and `table-6p-opponent-zoom.png`. At table scale the red cup, the black saucer, the brown soup with pink tofu and green scallion, the white eyebrows and mustache, the eye bars and the pink dots all read. On the far low-detail opponent plates the dish still reads as a red cup with white whiskers on a black saucer.
- `scripts/verify-scene-browser.js` in the task-owned page at 640 by 400, and a copy with miso soup in place of nigiri (`verify-scene-miso-soup.js`). Results are in `verify-scene.json` and `verify-scene-miso-soup.json`. On the first run of each script, the "seat resources stay bounded across matches" step saw the geometry count rise by one between matches (225, 226, 226 for the stock script and 233, 233, 234 for the miso copy). A fresh rerun of each passed all 5 checks (225 and 234 geometries in every match). The stock script never creates miso soup, so this is a timing effect in the scene's lazy uploads, not this recipe. The miso copy puts miso soup on the plate and in the hand, opens the dome, and runs the 2-seat and 6-seat transfers with card id reuse.
- `compose-comparison.py` rebuilds the comparison sheets from the saved screenshots.
- The rules and room suites were not run. This change touches only an isolated visual recipe.

## Review

Three independent Codex reviewers (gpt-6.1-sol, reasoning effort xhigh) review the uncommitted diff before commit. Each batch is fresh, and clean reviews from a failed batch are not reused.

- Batch 1 (geometry correctness and edge cases; card fidelity and visual quality; resources, performance, maintainability and test gaps): all three returned clean. The commit followed this batch.

## Limitations

- The card art is a small raster (about 100 by 135 points in the rules PDF). Small details, such as the number of hatch marks and the exact whisker shapes, are interpreted from a few pixels.
- The card draws the face in a flat front view. On a round bowl seen from above, a level line curves, so the eyes are tipped slightly to read level. From a straight front view they rise a little toward the middle.
- The card's mustache tips hang below the bowl in front of the saucer. Here they rest on the saucer, so they stay supported.
- In the hand tray the bowl is taller than before, so the back dish of a column is partly hidden behind the front one, as with other tall dishes.
- The menu icon atlas is not regenerated here. The parent regenerates it after integration.
