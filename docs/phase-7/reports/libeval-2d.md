# Library evaluation: 2D GPU and canvas renderers inside Remotion (key: 2d)

Scope: PixiJS v8 (imperative, plus a test of `@pixi/react`), Konva / react-konva, and Skia (`@remotion/skia` + `@shopify/react-native-skia` / CanvasKit), compared with the current approach: plain SVG plus DOM text with filters.

All work is in `/private/tmp/claude-501/-Users-arivainer-Projects-video-factory/6906a5f2-9942-4153-a8ae-7536f2898701/scratchpad/libeval/2d/`. The repo was not modified. No AI provider was called.

## 1. Spike setup

- Package versions: remotion, @remotion/bundler, @remotion/renderer and @remotion/skia at 4.0.549; react and react-dom at 19.3.1 (same as the repo); pixi.js 8.23.0; @pixi/react 9.0.0; konva 10.14.0; react-konva 19.3.2; @shopify/react-native-skia 2.14.0 (canvaskit-wasm 0.41.0); react-native-web 0.21.4; @fontsource/heebo.
- Browser: the repo's Chrome Headless Shell 158 (`node_modules/.remotion/chrome-headless-shell/...`). Machine: Apple M5 with 10 cores.
- One deterministic scene spec drives all four renderers: `src/spec.ts`. A ~25-line `PLAN` object (sky gradient, sun with glow, 4 parallax ridge layers with per-layer blur and speed, a blurred fog band, a water reflection with displacement, 200 seeded particles with glow, camera zoom, and Hebrew, mixed Hebrew+Latin and Latin text) feeds a mulberry32 PRNG. There is no `Math.random` and no wall clock. Every value is a function of `frame`.
- Renderer components:
  - `src/SvgScene.tsx`: baseline. Uses feGaussianBlur, feTurbulence + feOffset + feDisplacementMap, linear and radial gradients, and DOM text with `dir="rtl"`.
  - `src/PixiScene.tsx`: Pixi `Application` with `autoStart:false` and `sharedTicker:false`, ticker stopped, `preserveDrawingBuffer`. The scene graph is built once inside `delayRender`. `useLayoutEffect([frame])` mutates positions and then calls `app.renderer.render(stage)` synchronously. Uses BlurFilter, DisplacementFilter (seeded noise texture), an additive blurred copy of the particles for glow, and `Text` with dropShadow.
  - `src/PixiReactScene.tsx`: idiomatic `@pixi/react` `<Application>` + `<pixiGraphics draw>`, used only to test determinism.
  - `src/KonvaScene.tsx`: react-konva. Konva 10 native CSS filter strings (`blur(Npx)`) on cached nodes, `shadowBlur` glow, displacement through `filters={['url(#svgFilter)']}`, `Text direction="rtl"`, and a forced synchronous `layer.draw()` in `useLayoutEffect` (it does not rely on the rAF `batchDraw`).
  - `src/SkiaScene.tsx`: `SkiaCanvas` with Blur, DisplacementMap(Offset(Turbulence)), a `plus` blend layer for particle glow, and the `Paragraph` API with RTL direction. Fonts are loaded as bytes into a `TypefaceFontProvider`.
- Build and render scripts: `bundle.mjs` makes two bundles. The Skia bundle needs `enableSkia()`, a `react-native$ → react-native-web` alias and `LoadSkia()` before `registerRoot`. The main bundle needed `fullySpecified:false` for @pixi/react. `render.mjs` runs renderStill, renderFrames and renderMedia. `diff.mjs` does a pixel diff with pngjs.

## 2. Visual results (all images were opened and checked)

Stills at frame 45 (default GL): `out/{svg,konva,pixi,skia}/default/f45a.png`. Crops: `out/crops/text-compare-small.png` (title text, all four stacked in the order SVG, Konva, Pixi, Skia), `out/crops/water-compare-small.png` (water displacement, same order), `out/crops/pixi-top.png`, and `out/crops/skia-mp4-f60.png` (a frame pulled from the Skia MP4).

| Feature | SVG/DOM (current) | Konva | Pixi v8 | Skia |
|---|---|---|---|---|
| Layered parallax + per-layer blur | Yes | Yes (CSS filter on cached node) | Yes, with **visible rectangular filter-bounds artifacts** around the sun halo and glow, plus a hard edge where the far-ridge blur area ends. Raising `padding` did not fix it, nor did turning antialias off. | Yes, the cleanest |
| Glow | feGaussianBlur + feMerge | shadowBlur | Blurred duplicate + `add` blend (core has no glow; it would need `pixi-filters`) | Blur layer + `plus` blend, the best-looking |
| Displacement | feTurbulence + feDisplacementMap | Only through an SVG `url(#filter)` hack in ctx.filter. Fragile: the first attempt left an unfiltered 100 px strip because cache coordinates differ from SVG user space. | DisplacementFilter + a noise sprite we bake ourselves | DisplacementMap + Turbulence, native |
| Gradients | Smooth | Smooth | **Visible horizontal banding** in the sky (FillGradient renders into a 256 px texture by default) | Smooth |
| Hebrew text | Best: browser shaping, `dir=rtl`, CSS text-shadow | Good: `direction="rtl"` gives correct bidi | Hebrew glyphs are correct, but **mixed Hebrew+Latin is in the wrong order** ("7 שלב: Parallax 2D חלקיקים 200 עם"). Pixi has no text-direction option; the workaround is wrapping text in U+202B/U+202C (verified). With the default padding, the drop shadow was clipped into boxes; `padding:48` fixed it. | Correct bidi with `TextDirection.RTL`. Fonts must be fetched as bytes and registered by hand. CanvasKit does no per-glyph fallback within one family, so the Hebrew and Latin subsets need separate family names. The first render showed tofu for every Latin glyph. Group opacity on the Paragraph did not apply. |
| Text sharpness | Vector, at the composition scale | Canvas raster at pixelRatio 1 | Canvas raster uploaded as a texture | Vector glyphs (Skia) |

Overall look: Skia ≥ SVG ≈ Konva > Pixi (as configured out of the box).

## 3. Determinism (sha256 of the PNG, first 16 hex characters)

Stills at default GL, each in a fresh page. Frame 45 was rendered three times; the third time came after rendering frame 89 (out of order):

| Renderer | f45 (×3) | f0 | f89 | Result |
|---|---|---|---|---|
| SVG | c8169d3505b2db60 ×3 | 0691954b1a7a1ef2 | 0f791f059ace53ee | identical |
| Konva | 4391886822874dc2 ×3 | 7af7cb495f25b0f4 | 4d854eace2c3c8d3 | identical |
| Pixi | d5063ae0e4c230cb ×3 | 0005bc9d2969195e | 18d9205d7b39529d | identical |
| Skia | 97e8700ec478350b ×3 | be6135ea3a91ae67 | a6191f2519bd6ecb | identical |

`renderFrames` on frames 30–59: sequential (concurrency 1) compared with interleaved (concurrency 4), plus a standalone still of frame 45:

| Renderer | default GL | `gl:'angle'` (GPU, Metal) | `gl:'swangle'` |
|---|---|---|---|
| SVG | 30/30 identical | **11/30 identical**: 13–26 px per frame differ by 1 LSB (GPU raster of turbulence and blur) | 2/30 |
| Konva | 30/30 | 30/30 | 30/30 |
| Pixi (imperative, frame-driven) | 30/30 | 30/30 | 30/30 |
| Skia | 30/30 | 30/30 | 30/30 |
| **@pixi/react (idiomatic)** | n/a | **Not deterministic.** Runs 1, 2 and 3 had mismatched frames [33], [30, 33] and [31, 32]; run 4 matched. The bad frames are fully black (mean RGB 0.0 compared with 41.8), meaning they were captured before the async `app.init`. Evidence: `out/pixireact/stale-par4-31.png` compared with `stale-seq-31.png`. | |

Notes:
- @pixi/react uses a ConcurrentRoot reconciler, an async `init`, and ticker-driven drawing, so nothing ties its commit and draw to Remotion's frame or `delayRender`.
- @pixi/react 9.0.0 also fails to bundle under Remotion's webpack (`react-reconciler/constants` without an extension inside an .mjs file). It needs a `fullySpecified:false` rule.
- GPU outputs are bit-exact on this machine. They will not match across GPUs or drivers.

## 4. Performance (Apple M5, 1080×1920)

| | SVG | Konva | Pixi | Skia |
|---|---|---|---|---|
| renderStill, fresh page, default GL | 0.61–0.64 s | 0.63–0.65 s | 2.8–3.8 s (WebGL init + fonts) | 3.6–5.3 s (8 MB wasm + fonts) |
| 30 frames, default GL, conc 1 / conc 4 | 12.2 / 8.0 s | 9.9 / 3.8 s | 34.8 / 35.8 s | 48.4 / 48.7 s |
| 30 frames, `angle`, conc 1 / conc 4 | 4.6 / 2.1 s | 3.4–4.1 / 1.9 s | 3.6 / 2.1 s | 6.3 / 2.4 s |
| 30 frames, `swangle`, conc 4 | 55.6 s | 25.8 s | 30.3 s | 51.7 s |
| **MP4, 90 frames (3 s), h264 crf18 medium, default concurrency, default GL** | **21.5 s** | 6.8 s | 66.6 s | 134.0 s |
| **MP4, 90 frames, `gl:'angle'`** | **3.9 s** | 3.9 s | **2.9 s** | 4.2 s |
| MP4, `angle`, concurrency 8 | 3.5 s | 4.1 s | 3.0 s | 4.5 s |

MP4 outputs: `out/{svg,konva,pixi,skia}/angle/*.mp4`, each 0.86–1.2 MB, h264, 90 frames, 30 fps.

What the numbers show:
- The repo's renderer (`packages/video-engine/src/render/remotion.ts`) sets no `gl`. In Remotion 4.0.549 that gives `--use-gl` flags of `[]` (`getDefaultOpenGlRenderer` returns null; Remotion v5 changes the default to `'angle'`). In this mode, WebGL runs in software and is unusable for Pixi and Skia (about 0.7–1.5 s per frame), and SVG filters rasterize on the CPU.
- With `gl:'angle'`, all four renderers finish in roughly 3–4.5 s for this heavy 3 s clip. **The same SVG scene renders 5.5× faster** (21.5 s → 3.9 s). The only cost is the 1-LSB non-bit-exactness on a handful of pixels shown above.
- Under GPU rendering, the renderers are within about 30% of each other at this scene size. Pixi pulls ahead only when there are many more sprites (not measured above 200 particles).

## 5. Install size, bundle size, licences, maintenance

| | License | Version / last publish | Install (node_modules) | Minified / gzip JS |
|---|---|---|---|---|
| pixi.js | MIT | 8.23.0 / 2026-12-10 | 86 MB (all builds and maps) | 595 KB / 173 KB for the imports used |
| @pixi/react | MIT | 9.0.0 / 2026-11-25 (v8→v9 major within a year) | 12 MB | n/a; ESM packaging bug |
| konva + react-konva | MIT | 10.14.0 / 2026-12-09; 19.3.2 (peer react ^19.3.0) | 2.2 + 2.0 MB | 343 KB / 106 KB |
| @shopify/react-native-skia (+ canvaskit-wasm, react-native-web) | MIT (CanvasKit BSD-3) | 2.14.0 / 2026-11-18 | 22 MB + 26 MB + 5 MB, **plus about 726 MB of native binaries** (react-native-skia-android, -apple-ios, -apple-tvos, -apple-macos are hard dependencies) | canvaskit.wasm is 8.1 MB raw / 3.2 MB gzip, loaded in every render tab and every Player |
| @remotion/skia | Remotion licence (already in use) | 4.0.549 | 48 KB | needs a webpack override + alias |

Total spike install: 2.2 GB, almost all of it Skia's native binaries.

## 6. Fit with AGENTS.md rules and AI-planning efficiency

- AI planning efficiency is **the same for all four**. The planner emits the same compact JSON (the `PLAN` object). A renderer is our own code mapping JSON to drawing calls. None of these libraries changes the schema, and none needs AI-written code. SVG, react-konva and Skia map JSON to JSX declaratively, the same way the current motion-library does. Pixi needs an imperative scene-graph sync layer, because @pixi/react cannot be trusted under Remotion.
- `motion-library` is browser-only, and the web Player imports it.
  - Skia would force `LoadSkia()` (8 MB wasm) before `registerRoot` in both the render entry and the web app, plus a react-native-web alias in Vite.
  - Pixi uses one WebGL context per canvas. The browser caps contexts at about 16, which can be exhausted by storyboard thumbnails or multiple Players.
  - Konva uses Canvas2D, which has no such limit.
- All of them can be made deterministic, but only with the explicit pattern: `delayRender` around async init, draw synchronously in `useLayoutEffect([frame])`, no ticker, no rAF batching. The project would have to enforce this pattern itself.

## 7. Verdicts

- **SVG/DOM (current): KEEP as the primary renderer.** It reproduced every effect in the spike (parallax, blur, glow, displacement, gradients, 200 particles, camera) and has the best Hebrew/RTL text handling, with zero new dependencies.
  - Separate high-value finding: add `chromiumOptions: { gl: 'angle' }` (opt-in, configurable) to `renderMedia` and `renderStill`, after checking on the repo's real timelines (video and audio layers, golden or snapshot tests). It cut the SVG render time 5.5× in this spike. Caveat: ±1 LSB differences on a few pixels between runs, so nothing should compare output hashes bit-exactly. Remotion v5 makes `angle` the default.
- **PixiJS v8: ADOPT LATER**, and only as an isolated FX layer, if Phase 7 needs thousands of particles or sprites or GPU shader effects that SVG cannot do at speed.
  - Requires `gl:'angle'` (66.6 s vs 2.9 s).
  - Pattern: a `motion-library` component that owns one canvas, builds its graph inside `delayRender`, and renders synchronously per frame from the JSON spec.
  - Never use it for text: mixed RTL text comes out in the wrong order without bidi control characters, and canvas-raster text is worse.
  - Out of the box it has quality problems: filter-bounds boxes and gradient banding.
- **@pixi/react: REJECT.** It produced non-deterministic black frames (3 of 4 runs had mismatched frames), uses a concurrent reconciler with a ticker-driven draw, has an ESM packaging bug, and has made a major-version jump recently.
- **Konva / react-konva: REJECT.** It is deterministic and was the fastest under default GL (6.8 s vs 21.5 s for SVG), but under `angle` it is no faster than SVG. Its feature set is a subset of SVG's (displacement only through an SVG-filter hack), and it adds a second React reconciler. If a Canvas2D particle layer is ever needed, a dependency-free `<canvas>` component does the same job.
- **Skia (@remotion/skia + RN Skia): REJECT for now (ADOPT LATER only for a specific need such as our own SkSL shaders or mesh gradients).** It had the best visual quality and correct bidi, and it was bit-exact. But it brings about 726 MB of native binaries, an 8 MB wasm load per tab and per Player (adding 3–5 s to each still), webpack and alias surgery, manual font-byte loading, software-GL renders of 134 s per 3 s clip under the current default, and friction with the web Player.
