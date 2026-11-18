# 3D / art lane result

Owned files: `src/client/scene.ts`, `src/client/food.ts`, `public/assets/**`, `scripts/build-assets-reference.py`,
`docs/art-result.md`. Source is frozen as of this hand-off.

## Scene API (`src/client/scene.ts`)

```ts
new SushiScene(container: HTMLElement, onPick: (id: string) => void, options?: { onOpenTray?: () => void })
setHand(cards: { id, type, variant? }[])                 // own private hand
setPlates(players: { id, name, played: ScenePlayedCard[], desserts?: SceneCard[] }[], selfId: string)
setCovered(covered: boolean)                             // dome over own tray
setEnabled(enabled: boolean)                             // allow picking from the tray
setSelected(id: string | null)                           // optional external control of the chopstick-held dish
setMenuOpen(open: boolean)                               // the DOM paper menu is open: no picks or hover on the table
resize()
dispose()
```

* `ScenePlayedCard = { id, type, variant?, as?: { type, variant? }, flipped?, onWasabi? }`. `as` is rendered instead of
  `type`; a special order that copies something gets a small rainbow flag on the copied dish. `flipped` renders a closed
  kraft takeout pail (distinct from the open takeout-box bento card). A nigiri with `onWasabi` stacks on that wasabi.
* `onPick(id)` fires on a dish click (the scene also toggles its own selection like `main.ts`). `onOpenTray` fires on
  a click on the closed dome. Clicks are ignored while the menu is open or when the click target under the pointer is
  not the canvas (DOM UI on top); dish clicks also while the own cloche is not open and on a dish that is in the air or
  not in the latest hand. Animations never hold a click back (see `docs/polish/scene-animation.md`).
* `setMenuOpen(open)` only tells the scene that the paper menu covers the table. The first-person hands that used to
  hold the paper (camera-attached, with a `rect` argument) were removed in the scene-animation pass
  (`docs/polish/scene-animation.md`); the menu is a plain paper panel.

## What the scene does

* Seated POV at an oval kaiten conveyor (per the conveyor sketch): one rectangular emerald-lacquer tray per seat rides the
  belt; every tray is sealed by a superellipse ivory ceramic dome with a seigaiha band and coral knob. The own tray stops
  in front of the camera; opponents only ever show domes (no hidden data reaches the scene).
* Lid: dome lifts up and away when `setCovered(false)`, drops back when covered; hover nudges it.
* Picking: hover lifts the dish off its small family-coloured plate; selection lifts it and the 3D chopsticks hold it.
  When the picked id shows up in the own `played`, chopsticks carry it in an arc to the own long ceramic plate.
* Passing: a full hand change closes the dome, the belt advances one seat to the left (towards the next player in seat
  order), the tray arriving from the right is filled and opens (if not covered). Partial changes (spoon swaps, round
  end, new round) update in place with pop-in/shrink-out.
* Opponent seats: placemat, wooden riser with long plate (dishes face the camera), dessert shelf on a stand, bar stool with the player's seat buddy (a bare food character with stubby arms and feet, name tag and speaker overhead), teacup.
* Idle (no players): hero platter centred between the landing copy and host panel (salmon/egg/squid nigiri, maki,
  uramaki, wasabi), six domed trays and plated decor circling, chopsticks on a rest, soy dish, tea.
* Room: garden window (generated texture), sumi-e scroll (generated texture), shoji walls, shelf ceramics, emerald
  seigaiha noren over a doorway, bamboo planters, moss stones, ribbed paper lanterns (coral/ivory) with gentle sway, chef
  island with ikebana, plate stacks, hangiri and teapot. Warm hemisphere + soft-shadow key light + RoomEnvironment
  reflections, ACES tone mapping, warm fog.
* Responsive layouts: landscape and portrait (aspect < 0.9) camera, plate and rest positions; camera distance also fits
  the needed width. Mouse parallax in idle.
* Performance/lifecycle: pixel ratio capped (1.75 desktop, 1.5 coarse pointer or < 820px), shadow map 2048 (1024 on
  coarse pointer), belt slats one InstancedMesh, food templates merged per material, RAF paused when the tab is hidden,
  prefers-reduced-motion stops ambient motion and renders on demand, `dispose()` removes listeners/ResizeObserver,
  cancels RAF and disposes geometries, materials, textures, env map, food caches and the WebGL context.

## Food (`src/client/food.ts`)

`createFood(type, variant?, { detail?: 'high' | 'low' })` -> `THREE.Group`, plus `normalizeFoodKey`, `releaseFood`,
`disposeFoodResources`, `FOOD_KEYS`, and the cached measurement helpers `foodBounds` (exact bounds, rice grains
included) and `foodOutlines` (horizontal cross-sections) added by the scene-animation pass. Keys are the catalog kebab-case keys (case/space/underscore tolerant, a few aliases);
unknown keys give a generic rice ball. All 23 families plus `flipped`, every variant:

* nigiri 1 egg (layered tamago + nori band) / 2 salmon (marbled fat texture, draped slab) / 3 squid (scored, glossy);
  eel nigiri (grill-marked glaze, sesame, nori band).
* maki-roll 1/2/3 = that many pieces (salmon/tuna/cucumber fillings); uramaki 3/4/5 = that many inside-out pieces with
  tobiko and sesame; temaki cone on a wooden stand.
* onigiri 0 circle (with ume) / 1 triangle / 2 square / 3 rectangle, nori band clipped to each outline.
* tempura (two bumpy battered shrimp, red tails, basket), sashimi (salmon/tuna on geta, shiso), dumpling (pleated gyoza on
  lettuce), tofu, edamame, miso soup (tofu, wakame, scallion).
* specials: chopsticks cup, soy bottle, tea cup, open menu booklet, red renge spoon, rainbow cloche special order,
  bento takeout box, wasabi dollop on a pink dish. Desserts: pudding with caramel and strawberry, matcha ice cream with
  sakura, fruit 0-5 as the two printed icons (watermelon/orange/pineapple).
* Every dish has a kawaii face (several expressions, white eye rims on dark surfaces, blush). Rice bodies use one
  InstancedMesh of grains sampled over the surface (cached layouts); `detail: 'low'` (opponents) uses a rice texture.

## Assets and provenance

| Asset | Source | Used by |
| --- | --- | --- |
| `public/assets/reference/<dish-key>.png` (23) | Cropped from the official rules PDF (Gamewright; game by Phil Walker-Harding, art by Nan Rangsima) by `python3 -P scripts/build-assets-reference.py` (PyMuPDF) | Credited reference material available to the UI; not used in the 3D scene |
| `public/assets/textures/window-garden.jpeg` | Generated with gpt-image-2.5-sunburst via the imagegen skill CLI (`--model gpt-image-2.5-sunburst --size 1536x1024 --quality high`), prompt: serene Japanese garden, maple, pine, stone lantern, koi pond, emerald/ivory/coral, no text or people | Window view texture |
| `public/assets/textures/scroll-wave.jpeg` | Same model/CLI, 1024x1536: minimalist sumi-e wave, vermilion sun, two cranes on ivory washi, no text/seals | Hanging scroll texture |

Everything else (all food, props, room, textures like wood, nori, salmon marbling, seigaiha, placemats, labels) is
procedural code. The trailer (`references/reveal-trailer.mp4`, contact sheet) and the vision sketches were used only as
direction (covered domes, warm counter, oval conveyor with seat trays, a held menu, whose hands were later removed); no trailer frames or game art
are rendered. Blender was not used: the procedural Three.js geometry covered every model, so there is no unused GLB.
Generation ran in a temporary venv (openai SDK) because the system Python lacks it; that venv was deleted afterwards.

## Validation

* `npx tsc --noEmit -p .` (strict, whole project) clean after the final edit; `pnpm build` passed (bundle warning about a
  750 kB chunk only).
* Browser checks in an out-of-repo Vite harness (port 5199, real Chromium, Intel UHD 620 / D3D11): idle hero at
  1440x860 and 512x844, gameplay with 2/5/8 seats, lid click -> `onOpenTray`, dish hover lift, click -> `onPick` with the
  right id, chopstick hold, pick -> plate transfer, belt pass to the next tray, round end (empty hand) and new round,
  special-order flag, flipped pail, nigiri stacked on wasabi, the held menu (its first-person hands were later removed), food gallery of all
  families/variants (spoon handle fixed and re-checked last). Scripted state checks confirmed tray contents, picked dish on
  own plate, wasabi stacking and seat/tray counts.
* No parent-verified frame-rate or GPU-time benchmark is claimed. Rendering checks above establish behavior and composition on the tested viewports.

## Limits

* A full pass animation takes about 3.5 s; the next tray can be clicked once its cloche opens. Long backlogs run faster.
* Portrait gameplay frames the own tray and plate; far opponent seats are mostly out of view on narrow phones.
* Opponent dishes are small at the far side of 7-8 seat tables (low-detail models on risers).
* `references/` art and generated textures are not game data; reference PNGs are only credited reference material.

## Cleanup

Stopped my harness Vite server (pid 753446, port 5199) and closed its browser page; deleted
`~/.cache/task-tmp/sushi-art.3c8TNR` (harness, PDF renders, generation logs) and `~/.cache/task-tmp/imagegen-venv`.
No servers, worktrees or commits left by this lane. `dist/` from `pnpm build` is gitignored.

## Parent integration validation

The parent verified actual dome clicks and physical dish clicks in the integrated app at 1440px desktop and an emulated 390x844 touch viewport. Each selected the matching dish in the UI and enabled Play. A peer saw no public dish before both players committed; both then advanced to turn 2 with the same revealed dishes. Camera framing now centers the own plate on desktop and uses a seated perspective on portrait layouts, with four columns for the portrait personal plate. Public plate inspection and dessert counters provide readable opponent information on phones. The UI retains the own hand during special-action resolution so the next actual hand change still animates a pass.
