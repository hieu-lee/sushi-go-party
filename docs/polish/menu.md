# Menu polish

Scope: `src/client/food-assets/menu.ts` (exported recipe `menuProp`), evidence in `evidence/polish/menu/`, and this note. No shared files changed. No textures were added under `public/assets/polish/`. The page art is drawn once into a cached canvas texture at run time.

## References used

- Official card crop `public/assets/reference/menu.png`, plus a 900 dpi re-render of the same card from `references/official-rules.pdf`, page 7 (index 6). It is saved as `evidence/polish/menu/official-card-900dpi.png`. The art area is cropped to `official-card-art.png`, and the menu alone to `official-card-dish.png`. The card is built from small rasters, so the re-render is sharper but holds no extra detail.
- Rules text (`references/official-rules.txt`): "MENU (only use in 2-6 player games) ... draw 4 cards from the unused deck ... choose any 1 card to play immediately (except another menu card)". `src/game/catalog.ts` has one menu card with no variants. The three copies differ only in the printed order number (7, 8 and 9 in `ACTION_ORDER_NUMBERS`), which the engine stores apart from the variant, so one model covers every card. Any variant number passed in builds the same model.

## What the card shows

A bright crimson bifold menu stands open on a table. Both halves angle toward the viewer, so the spine is the farthest point and the outer edges come forward. The cover edges are thick and rounded, and a raised red frame runs round each cream page. Each page corner is cut by a small concave arc, so the red frame bulges into the page there. The pages are cream with faint white blossom sketches.

The left page has a large sign at the top: a red rounded panel, a coral band, a thin red line and a yellow field with concave corners, with "MENU" in bold red capitals. Below it are four dishes from the game with faces: an uramaki piece (white rice outside, colourful filling on top, squeezed eyes and an open mouth), a black maki roll topped with orange roe and two cucumber slices (yellow eyes), a pink tofu block with green and brown topping on a red tray, and a black temaki cone with rice and fish in its mouth. The right page has eel nigiri with a nori band, an onigiri with a red umeboshi centre and a dark nori rim over its top and upper sides, a green tea cup, a red miso bowl with white whiskers on a black saucer, the watermelon, pineapple and orange trio, and a bottom panel with green tea ice cream in a white bowl (with a sakura flower and a wooden spoon) beside a pink badge with white lines. A short brown price line sits under each dish.

## Visual changes

Before, the menu was two thin red slabs tipped back 0.15 rad around a black hinge. The hinge was at the front, so the V pointed toward the viewer, which is the opposite of the card. The pages showed a placeholder texture: "MENU" set in a web font over grey lines and nine plain coloured dots. The model floated 0.021 above its base, sat between z = -0.314 and -0.013 instead of round z = 0, and the two pages crossed each other at the hinge.

Now:

- **Covers.** Each half is a rounded board (0.32 by 0.60, 0.022 thick) with a 0.005 bevel, and both halves stand upright on their bottom edges. Each half turns 0.68 rad about the spine, so the outer edges come forward and the pages face in toward +z, as on the card. The material is a glossy crimson lacquer (`menu-lacquer`).
- **Frame.** A beveled raised ring stands 0.0048 above the cover face round each page, 0.0035 inside the cover edge. Its hole is the page window with a concave quarter-circle cut at every corner. The ring's bevel grows the solid, so the hole is cut wider by that amount and the visible window stays the drawn size.
- **Spine.** A round red capsule (radius 0.017) runs the full height between the halves. It covers the inner cover edges, and its rounded top stands just above them, as on the card.
- **Pages.** A printed sheet sits 0.0008 above each cover face and tucks 0.006 under the frame on every side. Both pages share one 1024 by 1024 canvas texture (`tex:menu-pages`). Each page is drawn in page units with the card's layout and colours: the sign, the eight dish drawings with their faces, the price lines, the faint blossom sketches and paper speckle. The page material (`menu-art`) uses the same texture as a soft emissive map, so the vertical pages read as light cream like the card instead of turning grey.
- **Raised plaques.** On high detail the "MENU" sign and the dessert panel are separate plaques that stand 0.0042 above the cover face, with red lacquer edges and a printed top cap. The cap samples the same texture at the same page position, so the art lines up with the flat print below. Low detail keeps both printed flat on the page.
- **Proportions.** The front view is 0.52 wide and 0.60 tall. That is close to the card's ratio of about 0.9, and the pages are narrow and tall as drawn on the card.

## Coordinate contract and footprint

The model is centred at x = z = 0 with its base at y = 0, and it opens toward +z. Bounds from `evidence/polish/menu/check.json`:

| | Before | After (high) | After (low) |
| --- | --- | --- | --- |
| x half-extent | ±0.402 | ±0.258 | ±0.257 |
| y range | 0.021 to 0.599 | 0 to 0.600 | 0 to 0.600 |
| z range | -0.314 to -0.013 | ±0.115 | ±0.115 |

Both covers touch y = 0 along their bottom edges. The outer bottom corners are about 0.28 from the centre, so on the hand-tray plates (dish scale 0.92 on a plate scaled 1.75) the menu stands where the plate floor is still below the dish base. The model stays inside the scene's pick proxy (1.05 by 0.62 by 1.0). The top, 0.600, matches the old one. With a full closed hand of menus, the dome still hides every one (`after-table-covered-full-hand.png`).

## Resources and performance

- Keys carry the dish name: materials `menu-lacquer` and `menu-art`, texture `tex:menu-pages`. No shared food-core material or texture is used or changed.
- `compact` merges the model into 2 draw calls at both detail levels (before: 3).
- Triangles: 6,617 on high detail and 1,420 on low detail (before: 636 at both levels). Opponent plates use low detail. Low detail uses fewer curve and bevel segments, a coarser spine, and no raised plaques.
- Texture memory: one 1024 by 1024 RGBA canvas texture, shared by both detail levels and by the emissive map.
- The boards, frames and plaques come from `ExtrudeGeometry`. Their faceted normals are replaced by creased normals: corners of faces that turn less than about 51 degrees apart are averaged, so bevels and rounded corners shade smoothly and flat faces keep crisp edges. Positions are welded with packed numeric keys, so this step is fast.
- The layout is fixed data, so every variant value and both detail levels share one design. The recipe runs once per detail level. Clones share the merged geometry and materials, and no resource changes per frame. Cold builds after `disposeFoodResources()` took 18 to 65 ms on high detail (this includes drawing the texture) and 6 to 13 ms on low detail afterwards. The spread comes from two check runs on a shared machine while other asset workers were busy; `check.json` holds the later, slower run.

## Checks run

- `pnpm check` (`tsc --noEmit`): pass.
- Render harness `evidence/polish/menu/harness.html` on a task-owned Vite dev server. It renders only `createFood('menu')` with the scene's hemisphere, key, rim and fill lights, the scene's room environment intensity and ACES exposure, and a shadow-receiving ground. It shows front, card angle, oblique, both sides, back, back oblique, top, table camera and underside views at high and low detail. It also has close-ups of both pages, the sign, the dessert panel, the spine top, the outer edge and corner, the base contact and the back cover. Each view was checked for floating parts, intersecting surfaces and missing faces. A card mode renders the card angle beside the official art. Evidence: `before-views-high.png`, `before-views-low.png`, `before-macros-high.png`, `before-macros-low.png`, `before-card-compare.png`, `after-views-high.png`, `after-views-low.png`, `after-macros-high.png`, `after-macros-low.png`, `after-card-compare.png`, `after-card-compare-low.png` and `official-comparison.png`. The before shots were taken with the original recipe restored temporarily, and the after recipe was restored and checksummed afterwards.
- Geometry checks on the real merged meshes at both detail levels (`check.html`, result `check.json`):
  - Bounds are centred on x and z with the base at y = 0, and they fit the pick proxy. Both covers' lowest vertices are at y = 0.
  - Every normal is finite and unit length.
  - Rays cast straight onto each page: all 164 points in the tucked sheet margin hit the frame first, so no sheet edge shows. All 132 points 0.004 inside the window edge hit the page art, so the frame does not cover the drawn page. The art sits 0.0008 in front of the cover face at the page centre. The check also confirms that its mirrored cover constants match the built sheet.
  - All 58 horizontal rays across the hinge, from in front and from behind at 29 heights, hit lacquer, so there is no gap between the covers and the spine.
  - Variant values none, 0, 1, 2, 7 and 9 build identical geometry at both detail levels. Clones share geometry and materials.
- Actual table scale in a real `SushiScene` at 1600 by 900 (`scene.html`): menus in the hand tray, on the own plate and on opponent plates, with two and six seats, plus a full hand of ten menus open and under the closed dome. Evidence: `before-table.png`, `after-table.png`, `table-zoom-compare.png`, `before-table-6p.png`, `after-table-6p.png`, `table-6p-opponent-zoom.png`, `after-table-full-hand.png` and `after-table-covered-full-hand.png`. At table scale the red frames, the "MENU" sign, the black maki and temaki, and the fruit and dessert colours all read. On the far low-detail opponent plates the menu still reads as an open red menu with cream pages.
- `scripts/verify-scene-browser.js` in the task-owned page at 640 by 400, and a copy with the menu in place of nigiri and wasabi (`verify-scene-menu.js`). Results are in `verify-scene.json` and `verify-scene-menu.json`. On the first run after each fresh page load, the stock script's "seat resources stay bounded across matches" step saw the geometry count rise by one between matches (224, 224, 225 and 225, 226, 226). Two more runs in the same page passed all 5 checks (228 geometries in every match). The stock script never creates a menu, and the menu texture is only drawn when a menu is first built, so this is the scene's lazy upload timing that other asset notes also report, not this recipe. The menu copy puts the menu on the plate and in the hand, opens the dome, and runs the 2-seat and 6-seat transfers with card id reuse. It passed all 5 checks on both runs in a fresh page (226 and 230 geometries, steady within each run).
- `compose-comparison.py` rebuilds the comparison sheets from the saved screenshots.
- The rules and room suites were not run. This change touches only an isolated visual recipe.

## Review

Three independent Codex reviewers (gpt-6.1-sol, reasoning effort xhigh) review the uncommitted diff before commit. Each batch is fresh, and clean reviews from a failed batch are not reused.

- Batch 1 (geometry, resources and performance; card fidelity, visuals and variants; maintainability, types and test gaps): two returned clean. The card fidelity reviewer found that the onigiri lacked the card's dark nori rim along its upper edges. The onigiri drawing now strokes its outline with a dark band over the top and down the upper sides that fades out above the base. All after screenshots, the comparison sheets and `check.json` were then regenerated.
- Batch 2 (a fresh set of three reviewers with the same three angles, run on the fixed change): all three returned clean. The commit followed this batch.

## Limitations

- The card art is a small raster (about 70 by 105 points in the rules PDF). The dish drawings on the pages are interpretations of a few pixels each. They keep the card's dishes, colours, faces and layout, but they are not exact copies.
- The page dishes are printed art on the page sheet, as on the card, not separate 3D models. Only the sign and the dessert panel stand out from the page, and only on high detail.
- Under the scene's ACES tone mapping the cream pages render a little darker and less yellow than the flat card colour.
- The menu is narrower than the old model (0.52 against 0.80 wide), because the card's pages are tall and narrow. At table scale it covers less of its plate than wide dishes such as nigiri.
- The menu icon atlas is not regenerated here. The parent regenerates it after integration.
