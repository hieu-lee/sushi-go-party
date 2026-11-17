# Chopsticks polish

Scope: `src/client/food-assets/chopsticks.ts` (exported recipe `chopsticksProp`), evidence in `evidence/polish/chopsticks/`, and this note. No shared files changed. No textures were added under `public/assets/polish/`. The only texture is a small procedural canvas for the cheeks.

## References used

- Official card crop `public/assets/reference/chopsticks.png`, and the card's embedded art image from `references/official-rules.pdf`, page 7 (index 6). The embedded image (194 by 290 pixels, converted from CMYK) is saved as `evidence/polish/chopsticks/official-card-art.png`. A 900 dpi render of the whole card frame is saved as `official-card-900dpi.png`. The cup and sticks alone are cropped to `official-card-dish.png`, with the card's small chopsticks corner icon painted over in the background colour.
- Rules text (`references/official-rules.txt`): "CHOPSTICKS. KEEP TO USE LATER. PLAY 2 CARDS FROM HAND. PLACE CHOPSTICKS IN YOUR HAND." `src/game/catalog.ts` lists no chopsticks variants. The three chopsticks cards carry the bonus-action order numbers 1, 2 and 3 (`ACTION_ORDER_NUMBERS`), which are stored as the card's order, not its variant, and the card art is the same. So one model covers every card, and any variant value builds the same model.
- Sizes, positions and colours were measured in pixels of the embedded art. The cup is 80 pixels wide and about 104 pixels tall, and the top ellipse shows that the card views the cup from about 19.7 degrees above.

## What the card shows

A tall cylinder cup with straight sides and a softly rounded base. It is a warm terracotta brown, light under the rim and deeper red-brown toward the base. The rim is a thin, pale pinkish band, and the inside is a saturated golden orange. Two light wood chopsticks stand in the cup and lean to the upper right, nearly parallel, with the right one a little lower. Each has a rounded wooden tip and, below it, painted bands of red, cream, red, amber, yellow and mint. The cup laughs: two closed, arched eyes in dark brown, a wide open mouth with a cream band of teeth, a red inner mouth and an orange tongue, and deep red cheeks, each with three short dark hatch marks and a small pink shine dot at its outer top. The card also has a small horizontal pair of chopsticks in its top-left corner. That is a card icon, not part of the dish, so the model leaves it out.

## Visual changes

Before, a pale wood-grain cup with a coral band held two red lacquer sticks, one with a white cap. It had round open eyes with shines, a small smile and pink blush. None of this matched the card: the cup colour, the inside, the sticks, the bands and the laughing face were all different.

Now:

- **Cup.** One revolved profile with analytic normals and vertex colours: a flat base with a rounded corner, a straight wall (radius 0.225, height 0.585 to the top of the lip, so height over width is 1.3 as on the card), a half-round pale lip, a golden inner wall, a concave fillet and a floor at 0.05. The wall darkens from a light terracotta under the lip to a deep red-brown at the base, and the inside darkens with depth. A repeated ring at the lip's inner edge gives the card's crisp line between the pale rim and the golden inside. The colours were tuned by sampling the rendered pixels against the card at the card's viewing angle. For example, the upper, middle and lower body render as `#b75928`, `#a23714` and `#98210f` against the card's `#b66a39`, `#a2420f` and `#942500`.
- **Chopsticks.** Two copies of one revolved stick: a rounded foot cap, a taper from radius 0.013 to 0.0235, a straight handle and a rounded tip. The six painted bands are vertex colours with crisp edges, placed at the distances measured on the card and scaled by 1.12 to undo the card's foreshortening. Each stick's pose comes from two contacts: its foot stands on the cup floor, and its shaft rests on the rounded lip near a chosen azimuth (145 and 110 degrees from the front). The pose code treats the lip as a tube around a circle. It tilts the axis from upright toward the resting point, in the vertical plane through the foot, and bisects the tilt until the shaft, at its local tapered radius, just touches that tube. In the front view the sticks cross the rim and reach the tips close to where the card shows them, and the right stick's tip sits lower and further right.
- **Face.** The eyes, mouth and cheeks are placed in card pixels and projected straight back onto the cylinder, so the front view reproduces the card's layout, including features that wrap well round the sides. Each feature is a lattice that follows the curved wall.
  - The eyes are domed strokes along a quadratic curve through the card's end and peak points. They are thickest in the middle and round off at the ends. They use a glossy dark brown.
  - The mouth is one lattice over the bowl shape, with rows repeated at the band edges, so the cream teeth band, the red inner mouth and the orange tongue meet with crisp edges. The teeth and the tongue dome slightly in proportion to their height, so they flatten where the bowl narrows to its corners.
  - Each cheek is a small textured decal: a soft deep red blush, three hatch marks and a pink shine dot, painted in card pixels. The right cheek mirrors the texture. The cheek columns are spaced evenly around the wall, so the decal stays above the curved wall near the sides, where the shine dot sits.

## Coordinate contract and footprint

The model is centred at x = z = 0 with its base at y = 0, and the face looks toward +z. Bounds (`evidence/polish/chopsticks/check.json`):

| | Before | After |
| --- | --- | --- |
| x extent | -0.234 to 0.272 | -0.225 to 0.370 |
| z extent | -0.234 to 0.243 | -0.266 to 0.229 |
| top y | 1.089 | 0.985 (high), 0.983 (low) |

The cup's footprint (radius 0.225) is a little smaller than before (0.234 at the old lip), so it sits on the plates and trays as before. The model is lower than before. The stick tips reach further right, as on the card, but stay above the cup, well clear of the plate.

The hand tray's closed dome is lower near its ends. With nine or ten cards in hand, a tall dish in an outer slot rises through it. The old model already did this. `check.html?only=dome` copies the dome and slot layout from `scene.ts` and measures the largest height of any vertex above the closed dome over hands of 1 to 10 cards. The old model rises 0.0985 above it (`before-dome.json`) and the new one 0.0965. The stick poses were chosen with this limit in mind, so the new model is no worse. `dome-compare.png` shows both models under the closed dome with a 10-card hand of chopsticks.

## Resources and performance

- Material keys carry the dish name: `chopsticks-cup`, `chopsticks-stick`, `chopsticks-face` and `chopsticks-cheek`. The texture key is `tex:chopsticks-cheek`. No shared food-core material is used or changed.
- `compact` merges the geometry by material into 4 draw calls at both detail levels (before: 7). The two sticks share one geometry, and the eyes and mouth share one vertex-coloured material.
- Triangles: 11.6k on high detail and 3.3k on low detail (before: 2.4k on both). Opponent plates use low detail. Low detail uses 32 instead of 72 segments around the cup, 8 instead of 16 around each stick, and coarser face lattices.
- The recipe runs once per detail level and holds no per-frame state. Clones share the merged geometry and materials. Warm rebuilds after `disposeFoodResources()` took 5 to 11 ms on high detail and 3 to 4 ms on low detail (`check.json`). Measured the same way with the previous recipe swapped in, the old chopsticks took 3 to 12 ms and 4 to 6 ms, and tempura took 32 to 74 ms and 15 to 26 ms.

## Checks run

- `pnpm check` (`tsc --noEmit`): pass.
- Render harness `evidence/polish/chopsticks/harness.html` on the Vite dev server. It renders only `createFood('chopsticks')` with the scene's hemisphere, key, rim and fill lights, the scene's room environment intensity and ACES exposure, and a shadow-receiving ground. It shows front, card angle, oblique, both sides, back, back oblique, top, table camera and underside views at high and low detail. It also has close-ups of the face from the front, at an angle and from the side, the stick tips, the rim and inside, the rim contact, the stick feet and the base. Each view was checked for floating parts, intersecting surfaces and missing faces. A card mode renders the card angle beside the official art. Evidence: `before-views-high.png`, `before-views-low.png`, `before-macros-high.png`, `before-card-compare.png`, `after-views-high.png`, `after-views-low.png`, `after-macros-high.png`, `after-macros-low.png`, `after-card-compare.png`, `after-card-compare-low.png` and `official-comparison.png`.
- Geometry checks on the real merged meshes at both detail levels (`check.html`, result `check.json`, all pass):
  - Sticks: points sampled across every stick triangle (the real faceted surface, at most 0.8 mm apart near the rim) are measured against the cup's real revolved profile, separately for the foot, the shaft inside the cup and the part near the rim. Each foot rests 0.0001 to 0.001 into the floor, by design. The shaft stays at least 0.017 clear of the walls. At the lip, no stick sinks in, and the largest gap is 0.0004 on high detail and 0.0011 on low detail. That is within the slack of the sticks' flat sides (16 sides on high detail, 8 on low), which the check allows for. The previous version of the pose, which used the handle radius instead of the tapered radius at the rim, fails this check on three of its four lip contacts, with gaps of 0.0015 to 0.0027. The two sticks never meet: each stick's surface stays 0.104 from the other's axis, against a radius of 0.0235.
  - Face: every eye and mouth vertex lies 0.0012 to 0.0064 outside the wall, and every cheek vertex 0.0005 outside it. Sampled at triangle centres and edge midpoints, the eyes and mouth stay at least 0.0011 and the cheeks at least 0.0003 above the faceted wall at both detail levels.
  - Every triangle of every mesh faces the same way as its vertex normals. No position is NaN.
  - Variants: variant values none, 0, 1, 2, 3 and 7 build identical geometry at both detail levels. Clones share geometry and materials.
- Actual table scale in a real `SushiScene` at 1600 by 900 (`scene.html`): chopsticks in the hand tray, on the own plate and on opponent plates, with two and six seats, with the dome open and closed, and with a 10-card hand of chopsticks. Evidence: `before-table.png`, `after-table.png`, `table-zoom-compare.png`, `before-table-6p.png`, `after-table-6p.png`, `table-6p-opponent-zoom.png`, `before-table-covered.png`, `after-table-covered.png`, `before-table-full-hand.png`, `after-table-full-hand.png`, `before-table-covered-full-hand.png`, `after-table-covered-full-hand.png` and `dome-compare.png`. At table scale the brown cup, the golden inside, the banded sticks and the laughing face all read. On the far low-detail opponent plates the dish still reads as a brown cup with a face and two light sticks.
- `scripts/verify-scene-browser.js` in the task-owned page at 640 by 400: all 5 checks pass (`verify-scene.json`). The same script with chopsticks in place of nigiri also passes all checks (`verify-scene-chopsticks.js`, result `verify-scene-chopsticks.json`). That run puts chopsticks on the plate and in the hand, opens the dome, keeps seat resources bounded (230 geometries in every match), and runs the 2-seat and 6-seat transfers with card id reuse.
- `compose-comparison.py` rebuilds the comparison sheets from the saved screenshots.
- The rules and room suites were not run. This change touches only an isolated visual recipe.

## Review

Three independent Codex reviewers (gpt-6.1-sol, reasoning effort xhigh) review the uncommitted diff before commit. Each batch is fresh, and clean reviews from a failed batch are not reused.

- Batch 1 (geometry correctness, card fidelity and visual quality, resources and maintainability): the card-fidelity reviewer returned clean. The other two found the same real issue. The pose solver used the handle radius (0.0235) instead of the tapered radius at the rim (about 0.0205) and treated the rim as a sharp edge, so both sticks hovered 1.5 to 2 mm off the lip. The old check missed it because it accepted the foot's floor contact as contact with the cup. The fix solves the pose against the lip's rounded tube with the local radius, and the check now samples the stick surface and measures the foot, the shaft and the rim separately.
- Batch 2 (fresh reviewers, same three angles, after the fix and with every after screenshot re-rendered): all three returned clean. The commit followed this batch.

## Limitations

- The card art is a small raster (194 by 290 pixels). Small details, such as the band widths, the hatch marks and the exact mouth curve, are interpreted from a few pixels.
- The face is projected from the card's front view onto the cylinder. Seen from the side, the outer features (the shine dots and the outer ends of the eyes) are stretched around the wall.
- The hand tray's closed dome is too low near its ends for this dish in the outer slots of 9- and 10-card hands, as it was for the old model. Fixing that needs a change to the shared scene layout or dome, which is outside this task.
- The card's chopsticks corner icon is not modelled.
- The menu icon atlas is not regenerated here. The parent regenerates it after integration.
