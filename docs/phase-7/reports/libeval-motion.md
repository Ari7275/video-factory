# Library evaluation: animation and timing libraries (key: motion)

Spike project (no repo changes): `/private/tmp/claude-501/-Users-arivainer-Projects-video-factory/6906a5f2-9942-4153-a8ae-7536f2898701/scratchpad/libeval/motion/`
- Compositions: `src/Root.tsx` (1080x1920, 30 fps, 90 frames each). Render harness: `render.mjs`, extra stills: `stills.mjs`, Node isomorphism and benchmarks: `node-iso.mjs`.
- Outputs: `out/` (MP4s, PNG stills, `frames-*` folders, `results.json`, `results-fg.json`, `node-iso.json`, contact sheets `out/sheet-*.png`).
- Environment: Apple M5 (10 cores), Node 24.18, Remotion 4.0.549 (every `@remotion/*` pinned to 4.0.549), React 19, the repo's Chrome headless shell 158 (`browserExecutable`), default `renderMedia` concurrency, H.264.
- No AI provider was called.

## Method
For each composition, `render.mjs`:
1. Renders stills with `renderStill`, in the order f60, f20, f60 again, f45. Each still gets a fresh `selectComposition`. This tests repeatability and out-of-order rendering.
2. Renders all 90 frames with `renderFrames`, which runs parallel tabs in order, and compares the SHA-256 of f20, f45 and f60 with the stills.
3. Renders a 3 s MP4 with `renderMedia` and times it.

Wherever a hash differed, I measured the pixel difference with ffmpeg (`blend=difference` + `signalstats`). I looked at every contact sheet.

## Results table (90 frames, 1080x1920)

| Composition | still ms | renderFrames ms | MP4 ms | still repeat equal | frames == out-of-order stills |
|---|---|---|---|---|---|
| T-iris (TransitionSeries) | ~390 | 2398 | 2055 | yes | f45: hash differs, max diff 1/255 (antialias) |
| T-wipe | ~390 | 2378 | 1948 | yes | yes |
| T-clockWipe | ~390 | 2472 | 1953 | yes | f60: max 1/255; f45: pixel-identical (only the PNG bytes differ) |
| T-slide (springTiming) | ~390 | 2334 | 1810 | yes | yes |
| T-flip | ~390-460 | 3793 | 2726 | yes | yes |
| T-fade | ~390 | 2637 | 3116 | yes | yes |
| PathDraw (evolvePath + tangent arrowhead) | ~400-500 | 2738 | 1929 | yes | yes |
| Morph (interpolatePath vs flubber) | ~400 | 2150 | 1470 | yes | yes |
| Noise (noise3D blob + noise2D drift) | ~385 | 2276 | 1833 | yes | yes |
| Gsap (paused timeline + DrawSVG/MorphSVG/MotionPath, seek(frame/fps)) | ~395 | 2239 | 1470 | yes | yes |
| GsapPure (GSAP tweening a plain object, rendered by React) | ~380 | 2143 | 1439 | yes | yes |
| MotionWall (motion/react `animate`) | ~400 | 2319 | 1889 | **NO** (max diff 135/255) | **NO** (all differ) |
| Misc (fitText, measureText, Lottie, bezier-easing, google-fonts Rubik) | ~385 | 2213 | 2139 | yes | yes |
| Blur none | ~430 | 2195 | 1682 | yes | yes |
| CameraMotionBlur samples=5 (whole scene) | ~405 | 6359 (2.9x) | 3889 (2.3x) | yes | yes |
| CameraMotionBlur samples=10 (whole scene) | ~470 | 12655 (5.8x) | 6687 (4.0x) | yes | yes |
| CameraMotionBlur samples=10 (moving layer only) | ~395 | 8320 (3.8x) | 5765 (3.4x) | yes | yes |
| Trail layers=6 (whole scene, opaque bg) | ~385 | 2370 | 1739 | yes | yes, but **no visible effect** (hash equals "none") |
| Trail layers=6 (moving layer only) | ~380 | 2718 (1.24x) | 2319 (1.38x) | yes | yes |

Bundle (webpack via `@remotion/bundler`): 7.5 s cold, about 2 s warm. Baseline throughput is about 45-60 frames/s for MP4 at 1080x1920 on the M5.

## Visual inspection (contact sheets)
- `out/sheet-transitions.png` (f45) and `out/sheet-mid.png` (f40): iris, wipe, clockWipe, slide, flip and fade all render correctly. Mid-flip (f40) is **solid black**, because both scenes are edge-on and nothing sits behind them. A parent background is required. The slide spring has almost finished by f40, as expected.
- `out/sheet-paths.png`: the evolvePath arrow draws on with a spring. The arrowhead follows `getTangentAtLength` correctly. Noise blob and drifting dots look organic.
- `out/sheet-morph.png` (frames 10-13): **`interpolatePath` pops** from the smooth circle (f10, t=0) to a 10-gon at f11 (t≈0.001). It linearizes the arc-based circle into the star's 10 line segments. flubber stays a smooth circle, and its morph is continuous. `interpolatePath` is fine only when both paths have compatible structure (same command count and types).
- `out/sheet-blur.png`: CameraMotionBlur blurs both the translating square and the rotating star convincingly. Trail wrapped around a scene with an opaque background shows nothing, because the top layer covers the lagged copies. Trail wrapped around a transparent foreground layer gives a visible ghost trail (`out/bfg-trail.png`). CameraMotionBlur on the foreground only (`out/bfg-cam.png`) gives the same look as the full-scene version.
- `out/sheet-gsap.png`: the GSAP DrawSVG stroke, MorphSVG circle-to-6-star (smooth, with the back-ease overshoot visible) and MotionPath rider (auto-rotated) are all correct at 0.67/1.5/2.0 s. MotionWall a/b at f60 show the box still near its start position, because motion's animation runs on wall-clock time since mount, not on the frame. Its output is wrong and non-deterministic. In Misc, fitText fits 900 px, measureText boxes "Hello שלום" correctly, Lottie renders the hand-written rotating square, and bezier-easing matches Remotion's `Easing.bezier` (max difference 3e-15).

## Node isomorphism (needed for the collision/preflight evaluator), from `out/node-iso.json`
| Function | Runs in Node | Cost per call |
|---|---|---|
| remotion `spring` / `interpolate` / `Easing.bezier` | yes (`remotion/no-react` exports only `interpolate` and `random`; `spring`/`Easing` need the main entry, which pulls in React) | 0.39 / 0.54 µs |
| @remotion/paths getPointAtLength / evolvePath / getBoundingBox / interpolatePath | yes, pure | 2.6 / 1.4 / 1.9 / 19.6 µs |
| @remotion/paths also exports `warpPath`, `scalePath`, `translatePath`, `cutPath`, `reversePath`, `getSubpaths` | pure | n/a |
| @remotion/noise noise3D | yes, pure, seeded by string, repeatable | 0.12 µs |
| @remotion/shapes make* | yes, pure | n/a |
| flubber interpolator(t) | yes, pure | 254 µs per call (setup 13 ms) |
| bezier-easing | yes | 0.08 µs |
| gsap core timeline.seek on plain objects | yes | 0.22 µs |
| gsap MotionPathPlugin.getPositionOnPath(rawPath) | yes | 0.16 µs |
| gsap MorphSVG/DrawSVG on elements | needs the DOM (only `stringToRawPath` helpers are pure) | n/a |
| popmotion / motion `spring` generators, `interpolate` | yes, pure, time-in-ms input | 0.07-0.1 µs |
| @remotion/layout-utils measureText/fitText | **no**: "measureText() can only be called in a browser." | n/a |

## Size, license and activity
| Package | Version | License | min / gzip (react and remotion external) | Last publish |
|---|---|---|---|---|
| remotion core | 4.0.549 | Remotion License (free for individuals and small companies; company license above the size threshold). Already a dependency. | 297 / 96 KB | Dec 2026 |
| @remotion/transitions | 4.0.549 | Remotion License | 115 / 33 KB (includes paths, shapes and motion-blur) | Dec 2026 |
| @remotion/paths | 4.0.549 | MIT | 45 / 15 KB | Dec 2026 |
| @remotion/shapes | 4.0.549 | MIT | 51 / 16 KB | Dec 2026 |
| @remotion/noise | 4.0.549 | MIT (+ simplex-noise) | 4 / 1 KB | Dec 2026 |
| @remotion/motion-blur | 4.0.549 | MIT | 14 / 5 KB | Dec 2026 |
| @remotion/layout-utils | 4.0.549 | MIT | small | Dec 2026 |
| @remotion/lottie + lottie-web | 4.0.549 / 5.13.0 | Remotion License / MIT | 305 / 78 KB (lottie-web 25 MB on disk) | lottie-web May 2025 |
| @remotion/google-fonts | 4.0.549 | MIT | 64 MB on disk; fetches fonts from the network at render time | Dec 2026 |
| gsap (+ MorphSVG, DrawSVG, MotionPath) | 3.15.1 | **GSAP Standard "no charge" License (Webflow), not OSI** | core 69/27 KB; with 3 plugins 107/42 KB | Dec 2026 (active) |
| flubber | 0.4.2 | MIT | 52 / 18 KB | 2022 (dormant since about 2017) |
| polymorph-js | 1.0.2 | MIT | not installed | 2019 (abandoned) |
| bezier-easing | 3.2.0 | MIT | <1 KB | Oct 2026 |
| popmotion | 11.0.5 | MIT | 16 / 7 KB | 2022 (folded into Motion) |
| motion (framer-motion) | 15.0.2 | MIT | react 152/54 KB; pure utils 9/4 KB | Dec 2026 |

### GSAP license detail (gsap.com/standard-license, fetched 2026-12-12)
- Grant: "use, reproduce, display, and implement GSAP Products ... solely for Permitted Uses".
- **Prohibited Uses**: "any implementation and/or use of GSAP Products in tools that allow users to build visual animations without code", and anything that "materially assists in creating a solution that competes with Webflow's visual animation building capabilities". "Competitive Products" are tools that "enable users to create, edit, or manage animations through a visual interface or builder".
- Webflow can terminate the license (you must then destroy all copies), and later versions may be withheld under amended terms. The FAQ says commercial use and the formerly paid plugins are free, and that "AI-generated code is not a Prohibited Use". It does not address our case: a product where users get animated videos from a prompt and a storyboard UI with no code.
- Video Factory is arguably "a tool that allows users to build visual animations without code". This is a material legal risk, and the license is not open source.

## Verdicts and how each plugs into compile/choreography

1. **Remotion core `interpolate` / `spring` / `Easing` (incl. `Easing.bezier`): ADOPT, and keep using it in motion-library rendering.**
   - For the shared evaluator in `contracts`, keep our own pure math. `contracts/choreography.ts` already has a cubic-bezier solver; Remotion's bezier matches it to 1e-15.
   - Do not make `contracts` depend on `remotion`, because the main entry pulls in React. If needed, `remotion/no-react` exposes `interpolate` and `random` only.
   - Port the spring formula (or call `spring` from video-engine) so preflight sees the same curve.
2. **@remotion/transitions: ADOPT for the per-graphic `transition` field** (fade, slide/push, wipe, iris, clockWipe, plus a custom presentation for "zoom").
   - Deterministic (antialiasing jitter of 1/255 or less between tabs, so golden tests need a tolerance rather than exact hashes). Cheap (about +0-10%; flip about +60%).
   - Plug-in: compile `transition{kind,dur}` to `TransitionSeries.Transition` with `linearTiming` / `springTiming`, and use `leadInFrames` for the overlap. TransitionSeries shortens total duration by the overlap, so compose must account for it.
   - Always put a background behind flip/3D. Pure timing math stays in contracts.
   - Remotion License is the same as the existing dependency.
3. **@remotion/paths: ADOPT** (MIT, pure, isomorphic, 15 KB gzip).
   - `evolvePath` for draw-on, `getPointAtLength`/`getTangentAtLength` for arrowheads and motion along paths, `getBoundingBox` for collision boxes in Node, `warpPath` for noise wobble of illustration paths.
   - **`interpolatePath`: only for structurally compatible paths.** It pops when command types differ (seen in `out/m10.png` → `out/m11.png`).
4. **@remotion/noise: ADOPT** (MIT, 1 KB, pure, seeded by string, 0.12 µs).
   - Use for idle wobble, drift, camera shake, stage particles, and as the seed source with `seed = graphic.seed + elementId`.
   - Use it in contracts or video-engine directly, since it is isomorphic.
5. **@remotion/shapes: ADOPT** as path generators for stars, polygons, pies and triangles (MIT, pure) in the object library and in morph endpoints.
6. **@remotion/motion-blur: ADOPT LATER, opt-in only.**
   - Measured cost: CameraMotionBlur multiplies render time by about 2.3x (5 samples) to 4-5.8x (10 samples). Wrapping only the moving layer still costs 3.4-3.8x.
   - Gate it behind an explicit "fast move" flag (camera whip, zoom-through), apply it per element only during the fast window (wrap in a Sequence), and use samples 4-6.
   - `Trail` is cheap (1.24-1.38x) but works only on transparent foreground layers. Wrapping the full scene shows nothing.
7. **@remotion/layout-utils: ADOPT in the browser/renderer only** for runtime overflow guards. It is **not usable in Node** ("can only be called in a browser"), so the authoritative text metrics must stay in `contracts/text-metrics.ts` + `font-metrics.generated.ts`, as the design already plans. We can use `measureText` in a Remotion still to generate and verify that metrics table.
8. **@remotion/lottie: ADOPT LATER.**
   - It works and is deterministic (it uses goToAndStop per frame), but adds 78 KB gzip, and value depends on having a curated, license-cleared local library of .json assets.
   - The AI can only pick an asset id, never author Lottie JSON. Useful for icons and micro-animations once an asset library exists.
9. **@remotion/google-fonts: REJECT for production.** It fetches from the network at render time and is 64 MB on disk. Keep the repo's local `@fontsource/*` approach for offline, deterministic renders.
10. **GSAP 3.15 (+ MorphSVG / DrawSVG / MotionPath): REJECT (licensing).**
    - Technically excellent and deterministic when a paused timeline is seeked to `frame/fps` in `useLayoutEffect`: all hashes matched in order, out of order and across parallel tabs, with no render overhead.
    - Its pure core also runs in Node (timeline.seek on objects 0.22 µs; MotionPath `getPositionOnPath` 0.16 µs). MorphSVG gives the best morph quality seen.
    - But: (a) the Standard License prohibits use in "tools that allow users to build visual animations without code", which is close to what Video Factory is; the license is revocable and not OSI.
    - (b) The DOM-mutating plugins bypass React state, so the Node evaluator cannot see what they did.
    - (c) Everything it offers us is covered by Remotion primitives + @remotion/paths + flubber.
    - Revisit only after legal review or written consent from Webflow.
11. **flubber: ADOPT (narrowly) for shape morphing between dissimilar shapes** (MIT, pure, isomorphic, 18 KB gzip).
    - The visual result is smooth. It is slow (254 µs per call at `maxSegmentLength: 4`, plus 13 ms setup), so memoize the interpolator per (from, to) pair, and use a coarser segment length in the Node evaluator, which only needs the bounding box at the endpoints.
    - The package is dormant but small and stable. Vendor it if it breaks.
    - Plan field: `morph: {to: assetId|shape, at, dur}`, and the validator only allows library shapes (never AI-written path strings, or sanitize them through `parsePath`).
12. **polymorph-js: REJECT.** Abandoned since 2019, and flubber covers the same need.
13. **bezier-easing: REJECT (redundant).** It equals `Easing.bezier` to 3e-15, and contracts already has a solver.
14. **popmotion: REJECT.** Unmaintained since 2022, superseded by Motion, and its pure spring generator duplicates `remotion.spring`.
15. **Motion (framer-motion) / motion/react: REJECT for rendering.**
    - It is driven by wall-clock time and requestAnimationFrame. Repeat renders of f60 differed (max pixel diff 135/255), and none of the parallel frames matched. The f60 image shows the box still at its start position.
    - Its pure utilities (`spring` generator, `interpolate`, `mix`; 4 KB gzip) are deterministic, but redundant.

## Recommended integration shape
- `contracts/choreography.ts`: pure presets (springs and back eases ported from Remotion's formula), seeded noise (port `@remotion/noise`'s simplex, or depend on `simplex-noise`, which is MIT and pure), and path sampling helpers. Neither contracts nor video-engine may depend on DOM-only libs.
- motion-library: `@remotion/transitions` for scene transitions, `@remotion/paths` (evolvePath and tangent) for connectors and draw-on, `@remotion/noise` for idle, stage and shake, `@remotion/shapes` for primitives, flubber for gated morphs, and opt-in `CameraMotionBlur` on fast camera moves only.
- Planner wire stays compact: `transition=iris;dur=0.6`, `enter=draw@c1`, `idle=wobble`, `morph=star@c2`. The AI never writes code or raw paths, only preset ids, cue references and numbers.
- Version pinning: every added `@remotion/*` package at exactly 4.0.549.
