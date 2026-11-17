# Integrated card-faithful food models

All 23 dish families, including the takeout worker's flipped pail, are integrated as 23 feature commits above `6dfe001`, ending at `488d585`. The recipes match the coordinator's `f6e8c4d` source exactly. This batch changes no rules, networking, shared food renderer, scene choreography or UI behavior.

The parent read all 69 distinct final reviewer threads: every final verdict was `CLEAN`, and all reviewers used Codex `gpt-6.1-sol`. Completed worker metadata confirmed `claude-opus-5-5` for every family. The final source files were compared with each worker's commit before integration. The original worker/reviewer links and commit mapping are preserved in [review-receipts.md](../../evidence/polish/review-receipts.md). Each family's detailed visual evidence remains under `evidence/polish/<family>/`.

## Shared thumbnails

All 43 catalog entries (families, variants and flipped pail) now use the polished models. The atlas exports the canvas's real alpha channel; the cropper preserves it instead of guessing the background from pixel colors. This keeps ivory food details and partially transparent edges intact.

To regenerate, open an isolated dev-server `/healthz` page and run:

```js
const manifest = await (await import('/scripts/render-menu-icons.js')).default();
const png = document.querySelector('canvas').toDataURL('image/png');
```

Save `manifest` as `evidence/menu-icons-manifest.json` and the decoded PNG data as `evidence/menu-atlas.png`, then run:

```sh
python3 scripts/crop-menu-icons.py evidence/menu-atlas.png evidence/menu-icons-manifest.json --out public/icons
```

Use `{detail: 'low'}` when calling the renderer to inspect the other detail level. Reload the page between passes to release renderer resources. A page screenshot composites the background and is unsuitable as cropper input.

## Validation

- `pnpm build` passes strict TypeScript and Vite. The JavaScript chunk is 1,052.08 kB uncompressed (324.34 kB gzip), with Vite's existing size warning. This is a build-size measurement, not a rendering-performance result.
- An isolated real Chromium page rendered all 43 entries at both high and low detail without renderer warnings or errors. The high-detail page also recorded a resource 404. Both atlases were inspected. Every tile was nonempty and had transparent margins on all four sides; the 43 published PNGs matched their high-detail atlas cells exactly. All 43 served icons decoded at 200 by 180 pixels. Bounds are retained in [menu-icons-check.json](../../evidence/menu-icons-check.json).
- A focused cropper fixture preserved transparent background, opaque ivory pixels and partial alpha exactly. The previous cropper failed that same fixture; opaque screenshot input is rejected by the new cropper.
- Rules and room suites were not repeated: no rules, server or connection code changed.

Final table placement, dish contact, tray motion and menu choreography are being checked by the separate scene task against these integrated recipes. This asset pass does not establish frame rate or animation smoothness.
