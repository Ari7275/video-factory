# Library evaluation: Three.js + @react-three/fiber via @remotion/three, and @react-three/drei

Key: `3d`. Spike dir: `/private/tmp/claude-501/-Users-arivainer-Projects-video-factory/6906a5f2-9942-4153-a8ae-7536f2898701/scratchpad/libeval/3d/`
(own `package.json`, npm; the repo was not touched). Machine: Apple M5, Node 24.18, Chrome headless shell
158.0.8127.2 (the repo's copy in `node_modules/.remotion`). No AI provider was called.

## TL;DR verdicts

| Library | Version | License | Verdict |
|---|---|---|---|
| `three` | 0.187.0 | MIT | **ADOPT LATER** (Phase 7b), as the engine behind an opt-in, preset-only `scene3d` layer |
| `@react-three/fiber` | 9.8.2 (peer react >=19 <19.4, OK with 19.3.1) | MIT | **ADOPT LATER** with three. Required by `@remotion/three`. |
| `@remotion/three` | 4.0.549 (exact pin works) | MIT (package.json; `remotion` core itself is under the Remotion license) | **ADOPT LATER** with three. It provides frame-synced `ThreeCanvas`. |
| `@react-three/drei` | 10.7.9 | MIT | **REJECT** as a dependency. Copy individual static helpers (with MIT attribution) if needed. |

The technology works. It renders deterministically when driven only by `useCurrentFrame()`, at about 20 fps for
1080x1920 on GPU ANGLE, and it composites cleanly under the existing 2D SVG layer. It is not a substitute for the
Phase 7 2D work (stage kits, SVG objects, characters, choreography). It adds a new class of visuals: a true 3D
hero object or environment with real lighting, shadows and a camera. Each preset costs real art-direction time. My
first planet had three visual bugs before it looked right (see "Failure modes"). The planner should never author
geometry. Adopt it after the 2D stage and camera land, as a gated operation with a small preset catalogue.

## What was built

- `src/PlanetScene.tsx` (composition `Planet`, 1080x1920, 90 frames at 30 fps), with:
  - A procedural low-poly planet. Icosahedron detail 40 with vertex colours and displacement from a seeded fbm
    noise (`src/rng.ts`, mulberry32, no `Math.random`). It has a polar cap, 26 seeded trees placed only on land,
    and a cloud shell with per-vertex alpha. Spin is `frame * k`.
  - **Atmosphere glow**: an analytic shader on a BackSide shell. For each pixel it uses the closest approach of the
    view ray to the planet centre, with additive blending and premultiplied alpha.
  - **Soft shadows**: a directional key light with a PCF shadow map (2048 px, `shadow.radius=6`), a blue rim light and a hemisphere fill.
    Trees cast soft shadows on the ice cap (visible in f89).
  - A **low-poly articulated character** made of capsules and an icosahedron head. It has a pivoted waving arm, a
    breathing scale, a blink every 75 frames and a back-eased entrance. All of it is a pure function of `frame`.
  - A **camera dolly**. `cameraAt(frame, duration, preset)` in `src/camera.ts` is the single source of truth. Presets are `dolly-in | orbit | crane-up`.
  - **2D-over-3D mixing**: a CSS gradient background sits *under* a transparent canvas (`gl.alpha`), and an SVG
    overlay sits *above* it. The overlay has a label pinned to the character's head, a dashed ring on the moon, a
    Hebrew RTL label and a CSS vignette. The SVG anchors come from `Vector3.project()` with the same `cameraAt()`
    function, so they track the 3D objects exactly through the dolly.
- `PlanetHeavy`: 4096 px shadow map, detail 64, 6000 stars.
- `src/DreiScene.tsx` (`Drei`) uses drei helpers naively: `Stars`, `Sparkles`, `Float`, `RoundedBox`,
  `MeshDistortMaterial` and `ContactShadows`.
- `src/ManyScene.tsx` (`Many8`, `Many24`) puts N simultaneous `ThreeCanvas` instances in one frame.
- Scripts: `bundle.mjs`, `stills.mjs` (renderStill with a reused browser, sha256 hashes), `media.mjs` (renderMedia h264) and `pixdiff.mjs`.

Final-look stills (please look at these):
- `.../libeval/3d/out/c-Planet-angle-f0.png`: establishing shot with a thin blue atmosphere rim, clouds, moon and stars.
- `.../libeval/3d/out/b-Planet-angle-f45.png` / `c-Planet-angle-f45.png`: mid-dolly, character waving, labels tracking.
- `.../libeval/3d/out/c-Planet-angle-f89.png`: close-up with soft tree shadows on snow and the label pinned to the head.
- `.../libeval/3d/out/sheet-c4.png`: contact sheet (every 10th frame) of the MP4.
- MP4: `.../libeval/3d/out/m-Planet-angle-c4.mp4` (1080x1920, 30 fps, 90 frames, 1.68 MB).

(`...` = `/private/tmp/claude-501/-Users-arivainer-Projects-video-factory/6906a5f2-9942-4153-a8ae-7536f2898701/scratchpad`)

## WebGL backends in headless Chrome (macOS, M5)

`chromiumOptions.gl`, `Planet` stills, one browser per backend. Frame times are steady state; the first still after launch adds about 0.4-1.6 s.

| gl | Works | ms/still (1080x1920) | Notes |
|---|---|---|---|
| `angle` | yes | **620-680** | ANGLE on Metal, real GPU. Recommended. |
| `null` (default) | yes, but slow | 1850-2600 | Headless falls back to **software** ("Automatic fallback to software WebGL has been deprecated", "GPU stall due to ReadPixels"). The repo's `remotion.ts` sets no `chromiumOptions`, so 3D would silently run on this path. |
| `swangle` | yes | 2450-7240 | SwiftShader through ANGLE (CPU). Bit-exact across runs. |
| `swiftshader` | **no** | n/a | "Error creating WebGL context" |
| `vulkan` | **no** | n/a | same |
| `egl` | **no** | n/a | same (Linux only) |
| `angle-egl` | **no** | n/a | same (Linux only) |

Note: a still includes PNG encode and screenshot overhead. Remotion's 2D still overhead is a few hundred ms anyway.

## renderMedia (H.264, `Planet`, 90 frames, includes selectComposition and encode)

| gl | concurrency | total | effective fps |
|---|---|---|---|
| angle | 1 | 7.77 s | 11.6 |
| angle | 2 | 5.12 s | 17.6 |
| angle | **4** | **4.56 s** | **19.7** |
| angle | 8 | 6.84 s | 13.1 (GPU contention, slower than 4) |
| angle (PlanetHeavy: 4096 shadows, detail 64) | 4 | 4.98 s | 18.1 |
| swangle | 8 | 58.67 s | 1.5 |

For context, the audit measured the current 2D-only final render at about 83 fps
(`audit-renderer.md:242`). A full-length 3D scene is about 4x slower on GPU ANGLE. That is roughly 90 s for 60 s of
video, which is acceptable. Scene complexity barely matters (Heavy costs about 10% more). The fixed per-frame
WebGL readback dominates. The best concurrency for WebGL is about 4, while 2D may want more, so a 3D render needs its own concurrency cap.

## Determinism

Everything in `Planet` is a pure function of `frame` and props. No `useFrame`, no clock and no `Math.random`.

| Test | Result |
|---|---|
| Same frame twice in the same session (angle) | identical: f45 `537792213b691640` x2, f0 `017be7ea2fb5a6c4` x3 |
| Same frame in separate browser sessions (angle) | f45 `537792213b691640` and f89 `b2bdfe704f81098d` identical across 4 sessions |
| Out-of-order rendering (angle): 89 then 45 then 0, vs 0, 45, 89 | **not byte-identical**: f89 `0d251393…` vs `b2bdfe70…`, f0 `b5c07cee…` vs `017be7ea…`. Pixel diff: **1-3 channel values differ by ±1** at a single pixel (899,702) on the atmosphere/limb. Visually identical, but byte hashes depend on render order. |
| swangle, two orders | **bit-exact**: f0 `4faf733f093cdccf`, f89 `67036a43f1db0cb1` both orders |
| default (software), two orders | **bit-exact**: f0 `97caa0aff4d503ff`, f89 `e0e1e4dfa33d4673` |
| angle vs swangle, same frame | 1.05% of channels differ, max delta 143 (edge antialiasing). Golden images are backend-specific. |
| MP4 concurrency 1 vs 4 vs 8 (angle) | 44/90 decoded frames differ by md5. PSNR 53.3 dB average, 48.8 dB minimum, which is imperceptible. |
| `Drei` scene f30, two sessions | **NOT deterministic**: 20% of channels differ, max delta 224. Stars and sparkles are in different places, the distort blob has a different shape and the Float offset differs (`keep-r1-drei-f30.png` vs `keep-r2-drei-f30.png`). Even within one session, f30 rendered twice gave different hashes (`3e72d3c5…` vs `48053511…`). |

Why: `@remotion/three` calls `advance(performance.now())`, so R3F's `state.clock` and the `useFrame` delta are **wall-clock**.
Any component that animates in `useFrame` from the clock, or seeds with `Math.random`, breaks determinism. The drei
source confirms this: `Math.random` or `clock.elapsedTime` appears in `Float`, `Stars`, `Sparkles`, `Cloud`, `CameraShake`,
`MeshDistortMaterial`, `MeshWobbleMaterial`, `MeshTransmissionMaterial` and `AccumulativeShadows`.

Conclusion: deterministic enough for production (visual), provided that (a) 3D code may not use `useFrame` or the
clock, (b) all randomness is seeded and (c) cache keys and golden tests do not rely on byte-identical PNGs under GPU
ANGLE. Use swangle for bit-exact golden tests in CI, at 3-7 s/frame, so only a few frames.

## Failure modes found

1. **Default `gl` is software.** Without `chromiumOptions: { gl: 'angle' }`, 3D silently renders about 3x slower on SwiftShader. `swiftshader`, `vulkan`, `egl` and `angle-egl` fail on macOS with "Error creating WebGL context". The render still fails loudly, which is good, because R3F throws. Map this to `StageError('webgl_unavailable', …, hint: 'set gl=angle')`.
2. **WebGL context cap (16).** `Many24` rendered "successfully", but logged "Too many active WebGL contexts. Oldest context will be lost". **8 canvases came out as broken-image placeholders on a white tile** (`out/x-Many24-angle-f10.png`). This is a silent visual failure. Rule: at most **one ThreeCanvas per graphic**, with a small budget including premounted Sequences. Never one canvas per element.
3. **Transparent canvas plus additive blending.** My first atmosphere shader wrote `alpha=1` and produced an opaque black disc over the CSS background (`out/b-Planet-angle-f0.png`). A FrontSide atmosphere shell drawn over near-limb trees tinted them cyan (`b-Planet-angle-f45.png`). Fixes: premultiplied alpha output and a BackSide shell. Lesson: every 3D preset needs hand art-direction and visual QA. An AI cannot be trusted to tweak shader or blending parameters.
4. **three r187 removed `PCFSoftShadowMap`.** R3F 9's default `shadows` and `shadows="soft"` still request it, which gives a warning and a downgrade. Use `shadows={{ type: PCFShadowMap }}` with `shadow.radius`, or VSM.
5. **API churn warning**: every render logs "THREE.Clock: This module has been deprecated. Please use THREE.Timer" (inside R3F 9.8). three ships monthly with breaking deprecations. Pin `three` exactly and upgrade deliberately.
6. **drei network loaders**: `Environment` presets fetch HDRIs from `raw.githack.com`, and `Text` (troika) resolves fonts from `cdn.jsdelivr.net`. These are non-local and fragile, and they conflict with an offline, deterministic render. Ship local assets only.
7. Frame 0 is handled by `advanceOnCreated`, and later frames by a `delayRender` per frame. This was correct in all tests. No blank or late frames appeared in the MP4 contact sheet.

## Size and maintainability

- On disk: three + R3F + @remotion/three + R3F deps ≈ **26 MB** (three alone is 23 MB, mostly examples and sources). drei and its transitive deps add **≈125 MB** (hls.js 32 MB, stats-gl 29 MB, three-stdlib 29 MB, @mediapipe/tasks-vision 21 MB, …).
- Browser bundle (esbuild, minified, react and remotion external):
  - `three` + `@react-three/fiber` + `@remotion/three` (realistic imports): **942 KB min / 252 KB gzip**. three tree-shakes poorly.
  - drei for just `RoundedBox` + `ContactShadows`: **+495 KB min / +127 KB gzip**.
  - The Remotion bundle (`build/`) with source maps is 49 MB. Bundle time is 3.4-11 s.
- This goes into `@vf/motion-library`, which is browser-only (allowed). Because the web Player imports motion-library, the web app pays about 250 KB gzip unless the 3D layer is `React.lazy`-loaded. It should be.
- Activity: three last published 2026-10-30 (monthly releases, about 100k stars), R3F 2026-12-06, drei 2026-12-03. All are healthy. `@remotion/three` follows Remotion's lockstep version (4.0.549 pin works, as AGENTS.md requires). It also exposes `@remotion/three/webgpu` (not tested; ADOPT LATER).
- Licenses (package.json): three MIT, R3F MIT, drei MIT, `@remotion/three` MIT. It depends on `remotion`, which is under the Remotion license the repo already accepts.

## AI planning efficiency

**Free-form 3D is a bad fit.** Scene graphs, materials, lights, shadow-camera frusta, blending and shader uniforms
are verbose and fragile. My own hand-written scene needed three visual fixes. It would also invite executing or
interpreting AI code, which is forbidden. **Preset scenes with parameters are an excellent fit.** The whole Planet
composition is driven by this prop object (about 300 bytes of JSON):

```json
{ "preset": "planet", "seed": 7,
  "palette": { "ocean": "#1d5fa8", "land": "#4f9a4a", "peak": "#e9e4d8", "atmosphere": "#6fb8ff", "sky": "#0b1030" },
  "cam": "dolly-in", "lightDeg": 35, "pose": "wave",
  "labels": { "hero": "Explorer", "planet": "כוכב לכת", "moon": "Moon" } }
```

Proposed contract (if adopted): a `scene3d` field on a graphic (gated by a new `OPERATION_IDS` entry and stripped
by `validateAndRepairPlan` when off), with
`{ preset: enum, seed, palette roles, camera: { preset: enum, from?, to? } | Phase-7 camera keys, light: { deg, mood },
subjects: [{ asset: enum, anchor: named, pose/state: enum }], labels via named anchors }`. Starter presets: `planet`,
`globe-route`, `product-turntable`, `molecule`, `terrain-flyover`, `room-interior`, `solar-system`, `cell`. The 2D
elements attach to **named 3D anchors** (`hero.head`, `moon`, `planet.limb`), projected with the shared camera
function. This is proven pixel-accurate in the spike. Captions and labels stay crisp SVG, with RTL, fonts and the
caption safe area untouched. Do not draw 3D text.

## Is 3D under 2D viable?

Yes, proven. Order: CSS/2D stage background → transparent `ThreeCanvas` → SVG elements and labels → captions and finish (vignette).
The 3D layer is one more "stage layer" under the existing element graph. The 2D camera (x, y, zoom) can drive the 3D
camera preset, or the 3D layer can own the camera and expose anchors. Constraints: one canvas per graphic, and
premount the next scene's canvas only one Sequence ahead (context budget).

## Recommended guardrails if adopted

- Renderer: `chromiumOptions: { gl: 'angle' }` and 3D concurrency ≤ 4. On context failure, `StageError` with a hint. Do not use the default `gl` for 3D.
- Lint and grep checks in motion-library 3D code: forbid `useFrame`, `clock`, `Math.random`, `performance.now`, `Date.now` and `@react-three/drei` imports.
- Seeded PRNG only (the spike's `rng.ts`). Geometry is built in `useMemo` keyed on seed and params.
- Golden tests under `swangle` (bit-exact). Production uses ANGLE. Caches keyed on inputs, not output bytes.
- Lazy-load the 3D layer in the web Player.
- Bump the render stage version and update CONTENT_CREATION_GUIDE.md when it ships, as AGENTS.md requires.
