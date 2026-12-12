# Phase 7 library decisions (authoritative, amends PHASE7_ARCHITECTURE.md)

Evidence: the libeval-{3d,2d,motion,assets}, audit-renderer and research-motion reports. I inspected the 3D contact sheet, the asset combo frame and the transitions sheet. Wave 2 is uncommitted and these decisions keep its contracts.

**Placement rule.** Anything the Node preflight must evaluate stays in pure, React-free `contracts`. Libraries that only draw go in `motion-library`. Checked in the sources: `@remotion/noise` imports the main `remotion` entry (React). `@remotion/paths` uses `remotion/no-react`.

## 0. `gl: 'angle'` render setting: ADOPT now
- **Measured gain:** SVG MP4 21.5 s → 3.9 s (5.5x). 3D and Pixi need it.
- **Cost:** invisible differences of about 1/255. Remotion v5 makes it the default anyway.
- **Change in `render/remotion.ts`:** pass `chromiumOptions.gl` to `renderMedia` and `renderStill`.
  - Default `'angle'`; `VF_RENDER_GL=swangle` for golden tests.
  - Include it in `studio_render` inputs and bump that stage's version.
  - If WebGL fails, raise `StageError('RENDER_GL', …)` with a hint. Never fall back silently.
- **Validate first:** one real timeline with video and audio under both settings.
- **Tests:** compare decoded frames with a tolerance (≤2/255). Never compare MP4 hashes.

## 1. Decisions

| Candidate | Verdict | Reasons (capability, Remotion fit, determinism, measured speed, license, maintenance, planning) |
|---|---|---|
| remotion `interpolate`/`spring`/`Easing` | ADOPT (already in use) | Renderer only. Contracts keeps its own bezier, which matches to 3e-15. |
| `@remotion/transitions` 4.0.549 | **ADOPT** | iris, wipe, clockWipe, slide and fade render correctly at low cost. Edge differences are ≤1/255. Remotion license already applies. 33 KB gz. Wire stays `kind=iris;dur=0.6`. |
| `@remotion/paths` 4.0.549 | **ADOPT** (motion-library) | Draw-on with `evolvePath` and arrowheads from tangents. MIT, 15 KB. Do not use `interpolatePath` for morphs: it jumps (`m10`/`m11`). |
| `@remotion/shapes` 4.0.549 | **ADOPT** (motion-library) | Star, polygon and pie primitives for objects v2. MIT. Already pulled in by transitions. |
| `@remotion/noise` | REJECT | It imports React-bearing `remotion`, so it cannot run in contracts. It only wraps simplex-noise. |
| `simplex-noise` 4.0.3 | **ADOPT** (contracts) | MIT, no dependencies, pure. Gets a seeded PRNG every time; its default uses `Math.random`. |
| `@remotion/motion-blur` | ADOPT LATER | Render time x2.3 at 5 samples, x4.0 at 10. `Trail` is invisible over an opaque background. |
| `@remotion/layout-utils` 4.0.549 | ADOPT, dev tooling only | Fails in Node. Used only to calibrate the contracts metrics tables, never at runtime. |
| `@remotion/lottie` + lottie-web 5.13.0 | ADOPT LATER | Deterministic, 78 KB gz. Needs a curated, linted light-build pack; the license forbids bulk import. Not on the critical path. |
| flubber 0.4.2 | ADOPT LATER | The only clean shape morph. Dormant since 2017, 254 µs per call, and no Phase 7 feature morphs. Vendor it when needed. |
| three 0.187.0 + @react-three/fiber 9.8.2 + @remotion/three 4.0.549 | **ADOPT LATER (7b)** | High quality (planet spike). Deterministic under angle (same order) and swangle (any order). 19.7 fps at concurrency 4, about 4x slower than 2D. 252 KB gz. MIT. About 300 B of preset JSON. |
| pixi.js 8.23.0 | ADOPT LATER | Effects layer only. Banding, blur boxes, RTL errors and a hand-written per-frame sync layer. |
| SVG/DOM renderer | KEEP | Reproduced every effect, best Hebrew/RTL, 3.9 s with angle. |
| rough.js 4.6.6 | **ADOPT** (motion-library) | "Sketch" look. MIT, pure `toPaths`. Needs a non-zero seed from the element id; seed 0 falls back to `Math.random`. |
| d3-shape 3.2.1 | **ADOPT** (contracts) | ISC, pure curves, areas and arcs for plots and curved connectors. Renderer and collisions share the same path data. |
| DiceBear core/open-peeps/notionists 9.4.3 | **ADOPT** (motion-library) | CC0 busts with 30 named faces (expressions) and colour options (cast palette). Pure and synchronous. Ids prefixed per instance; never `randomizeIds`. No limbs. |
| Fluent Emoji (colour SVG), Noto Emoji, Phosphor duotone | **ADOPT** (build-time subset) | Full-colour objects far above today's silhouettes. MIT, Apache-2.0, MIT. Fluent 3D PNGs rejected: 256 px. |
| game-icons, Kenney, Humaaans, full-body Peeps, `@remotion/three/webgpu` | ADOPT LATER | Need a credit UI or manual preparation; webgpu not tested. |
| GSAP 3.15.1 | REJECT | Revocable non-OSI license bans "no-code animation builders". Its DOM-plugin motion is invisible to our Node evaluator. |
| Motion 15, popmotion, polymorph-js, bezier-easing | REJECT | Motion runs on real time (135/255 drift); the rest are abandoned or redundant. |
| drei 10.7.9 | REJECT | Real-clock animation (20% of values differ between sessions), CDN downloads, 125 MB install. |
| @pixi/react, Konva, Skia | REJECT | Black frames in 3 of 4 runs; no faster than SVG; 726 MB of native binaries and 8.1 MB wasm per tab. |
| google-fonts, Rive, OpenMoji, Twemoji, unDraw, trianglify | REJECT | Network fetch at render; non-bit-exact Rive with unpkg wasm; licenses (share-alike, credit, app/AI ban, GPL). |

## 2. Amendments to PHASE7_ARCHITECTURE.md

**A1. Transitions (§7, Rendering).** Use `@remotion/transitions` presentation components, not `TransitionSeries`.
- **Why:** `TransitionSeries` shortens the timeline, breaking captions, audio and `leadInFrames`.
- **How:** `GraphicView` drives the presentation over the existing overlap, with progress from our own `localT`.
- **Mapping:** `fade`→`fade()`, `push`→`slide()`, `wipe`→`wipe()`, `iris`→`iris()`.
  - Add `clock`→`clockWipe()` to the kind enum (optional, so old plans still parse).
  - `zoom` and `match` stay custom; match needs shared element ids.
- **Exclusions:** no `flip` (black mid-frame) and no WebGL presentations.
- **Gating:** the `transitions` operation. Check prop names against the 4.0.549 typings.

**A2. Path draw and arrows.**
- `enter=draw` and arrow draw-on render through `evolvePath(draw, d)`.
- The arrowhead is placed by `getTangentAtLength` and grows with draw.
- The `draw` multiplier still comes from `evaluateChoreo` in contracts. `contracts/path-geometry.ts` remains the collision geometry.
- A video-engine parity test checks `getPointAtLength` against contracts flattening (≤0.5% of the box).

**A3. Noise.**
- New `contracts/noise.ts`: `noise1/2/3(seedKey, …)` over `simplex-noise` with mulberry32 seeded by hash(graphic seed, element id).
- `evaluateChoreo` idle presets (`drift`, `sway`, `float`, `twinkle`), `cameraAt` shake and stage particles use only this.
- Ban `Math.random`, `Date` and `performance.now` in contracts and motion-library with a lint or test grep.

**A4. Text metrics.**
- `contracts/text-metrics.ts` and its tables are the only runtime source.
- Add `scripts/calibrate-font-metrics` (video-engine devDep `@remotion/layout-utils`), which renders a probe composition in Chrome and fails CI on >1 px drift.

**A5. Objects v2 and assets.**
- Object library v2 stays custom: 3-tone shaded SVG with light direction and `variant`/`state`, using `@remotion/shapes` for primitives.
- Add an **asset registry**:
  - A build script copies 150–300 curated items into `motion-library/src/assets/generated/` (SVG bodies, ids prefixed).
  - It writes `contracts/src/asset-registry.generated.ts` (id, kind, colour roles, aspect, licence).
  - The build fails on an asset that needs credit and has none.
- **Planner:** `icon=fx:rocket` (3–5 tokens per id). The validator strips unknown ids and recolours on fixed-colour assets. Registry `aspect` feeds the element fit.

**A6. Characters.**
- Cast gains an optional `style: 'rig' | 'peep' | 'notion'` (default `rig`).
  - `peep` and `notion` render DiceBear busts. Expressions map to named faces and the palette maps to skin, clothing and hair.
  - The seed comes from the cast id.
- Poses and walk cycles exist only for `rig`. The validator drops `poses` on bust styles.
- The full articulated rig remains custom because no CC0 library provides limbs.

**A7. Sketch finish and curves.**
- `finish.sketch?: 0|1` (wire `finish sketch=1`) renders rect, ellipse, path and arrow through rough.js.
  - Seed comes from the element id.
  - The boil period is 4 frames.
  - Collision uses the unroughened geometry. The jitter is at most 1.5% of the box.
- d3-shape lives in contracts. Compile converts plot series and `curve=` connectors into path data.

**A8. 3D (Phase 7b), not a free element type.**
- **What:** a graphic-level `scene3d = { preset, seed, roles, camera, light, pose, anchors }` layer between the stage and the 2D world.
- **Gating:** operation id `scene3d`, stripped by the validator when off.
- **Presets:** planet, globe-route, product-turntable, molecule, terrain-flyover, solar-system.
- **Anchors:** contracts exports preset cameras and named anchors projected to frame fractions, so 2D labels and collisions use the same numbers.
- **Rules:**
  - One `ThreeCanvas` per graphic (Chrome keeps 16 contexts).
  - Concurrency ≤4.
  - No `useFrame`, clock, `Math.random` or drei.
  - Lazy-loaded in web.
  - Golden tests under `swangle`.
- **Timing:** ships after stage, camera, characters and choreography.

## 3. Exact additions (all exact pins; every `@remotion/*` at 4.0.549)

- `packages/contracts` dependencies: `simplex-noise@4.0.3`, `d3-shape@3.2.1` (+ `@types/d3-shape` dev).
- `packages/motion-library` dependencies:
  - `@remotion/transitions@4.0.549`, `@remotion/paths@4.0.549`, `@remotion/shapes@4.0.549`
  - `roughjs@4.6.6`
  - `@dicebear/core@9.4.3`, `@dicebear/open-peeps@9.4.3`, `@dicebear/notionists@9.4.3`
- `packages/motion-library` devDependencies, for the asset build script only: `@iconify/utils@2.3.0`, `@iconify-json/fluent-emoji@1.2.7`, `@iconify-json/noto@1.2.10`, `@iconify-json/ph@1.2.2`.
- `packages/video-engine` devDependencies: `@remotion/layout-utils@4.0.549`.
- Phase 7b: `three@0.187.0`, `@react-three/fiber@9.8.2`, `@remotion/three@4.0.549` in motion-library.
- Nothing is added to `apps/web`, which still imports only contracts and motion-library.

## 4. What stays custom, and why
- **Contracts evaluators:** choreography, camera, parallax, cues, `resolveElements`, path geometry, text metrics, safe areas and caption layout. Node collision must see exactly what Chrome draws, and no library is React-free and covers this.
- **Transition timing:** owned by compose.
- **Visual systems:** stage kits, finish filters, focus dimming, the rig and objects v2. These are cheap in SVG and keep one colour-role art direction.
- **Planner wire:** unchanged in shape; new values are only enums or registry ids. The AI never writes paths, Lottie, shaders or code.

## 5. Required follow-ups
- Bump `studio_compose` and `studio_render` when A1–A7 land.
- Update CONTENT_CREATION_GUIDE.md for transitions, the sketch look, the asset ids and cast styles.
- Add third-party notices (MIT, Apache-2.0, CC0 provenance) to the repo.
