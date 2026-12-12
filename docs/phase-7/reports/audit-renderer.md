# Audit: graphics representation and renderer capabilities (Phase 7 baseline)

Read-only audit. No repo or workspace file was modified. One side effect: `ensureRenderBrowser()` downloaded
Chrome Headless Shell (140 MB) into `node_modules/.remotion` (git-ignored, outside `workspace/`); it was missing,
so any render would have triggered the same download.

Evidence (all in scratchpad `/private/tmp/claude-501/-Users-arivainer-Projects-video-factory/6906a5f2-9942-4153-a8ae-7536f2898701/scratchpad/render/`):
`render-fixture.cjs` (the zero-AI render script), `plan.json`, `timeline.json`, `still-1..5.png`,
`fixture-720p.mp4`, `fixture-1080p-final.mp4`, `bundle/` (copy of `workspace/cache/remotion-bundle-b79e0aa817fefe7a`).

Versions: Remotion **4.0.549** everywhere (`remotion`, `@remotion/bundler`, `@remotion/renderer`, `@remotion/player`),
React 19.3.1, `lucide-react` ^1.88, `@fontsource/heebo` + `@fontsource/rubik`. **Not installed**: `three`,
`@react-three/*`, `@remotion/three`, `@remotion/transitions`, `@remotion/shapes`, `@remotion/noise`,
`@remotion/motion-blur`, `@remotion/layout-utils`, `@remotion/lottie`, `@remotion/google-fonts`, lottie, gsap, skia,
rive, d3, flubber. `@remotion/paths` exists only transitively (via `@remotion/studio`), not as a dependency.

---

## (a) Capability map

### Two separate visual systems
1. **MotionScene overlays** (`Timeline.overlays`, `motion-library/src/scenes.tsx`): fixed templated cards —
   `hookTitle, keyPoint, bulletList, stat, quote, chapter, lowerThird, keyword, callToAction, illustration`
   (registry `scenes.tsx:565`). Glass card with accent border, spring entrance, `exit()` fade. This is what offline
   (`planStudioLocal`) studio videos get: `compile.ts:99-117` maps every scene to hookTitle/keyPoint/bulletList/
   quote/lowerThird when the plan has no graphics. That is literally a slide deck.
2. **Declarative graphics** (`Timeline.graphics`, `motion-library/src/graphics.tsx`): positioned primitives with
   keyframe tracks. This is what provider-planned studio videos get (overlays are emptied, `compile.ts:99`).

### Element types (`contracts/src/graphics.ts:14-28`) and how they are drawn (`graphics.tsx`)
| type | rendering | notes |
|---|---|---|
| group | empty div; children positioned in its box | `clip` → `overflow:hidden` (only mask) |
| text | flex div, `pre-wrap`, `fontFamily = preset.headingFont` | no auto-fit, no letter-spacing, no italic, no per-word reveal, no outline, no highlight |
| math | `MathText` (`graphics.tsx:41`): `^`/`_`, `a/b`, `sqrt()`, 12 Greek names | token-level, not TeX |
| rect / ellipse / ring | div with CSS `background` + `border`; ellipse/ring = `borderRadius:9999` | |
| line / arrow | rotated div of length `draw*len`; arrowhead = CSS border triangle shown only when `draw>0.85` (`graphics.tsx:199`) | straight only; no curved connectors, no arrowhead styles |
| path | SVG `polyline` of flattened points per subpath (`PathShape`, `graphics.tsx:81`) | `draw` via dash offset on one subpath; viewBox 0..100 stretched non-uniformly to the box; each subpath filled independently (no holes / fill-rule); stroke width `sw*min(w,h)*4` (different unit from every other element) |
| icon | lucide-react, 50 names (`icons.tsx`) | single-stroke line icons |
| chart | flex bars or SVG polyline/circles (`graphics.tsx:227`) | bar grow is hard-coded (`t - i*0.06`) |
| particles | 4–24 dots, seeded; drift down or spread along a path (`graphics.tsx:262`) | |
| object | `ProceduralObject` SVG silhouette (`objects.tsx`) | see below |

### Semantic node kinds (`contracts/src/semantic.ts:13-34`)
The model emits `AiGraphicNode` (`id,parent,kind,x,y,w,h,fill,text,style,data,motion`). Kinds = the 13 element types
plus 7 macros compiled to elements:
- `label` → text with `link: label <target> <anchor> dx dy s` (`semantic.ts:344`)
- `connector` → line/arrow with `link: connect a anchor b anchor` (`:350`)
- `follower` → ellipse with `link: follow <path> mode`, auto `along` 0→1 track (`:357`)
- `plot` (and `chart` whose data contains `=`) → group + axis path + bars/series/markers/labels (`plotElements :165`)
- `flow` → up to 6 rects + texts in a row + arrow connectors (`flowElements :267`) — always a horizontal row
- `compare` → up to 3 objects/rects + labels (`compareElements :299`)
- `axes` → L-shaped path

### Style keys (`style` bag, `semantic.ts:120-154`)
`stroke, sw, radius, rot, op, font, weight, align, dir, icon, clip, seed, dash, asset, anchors` (+ `target` for label).
`seed` doubles as object "detail" level (`graphics.tsx:219`).

### Paint (`graphics.ts:111-131`, `graphics.tsx:20`)
`#rrggbb`, `linear(deg,#a,#b[,#c])`, `radial(#a,#b[,#c])`. Gradients are CSS strings, so they only work where the value
lands in CSS `background`: rect/ellipse/line. On `path`, `object`, `icon`, `chart` SVG fills and on text `color`, a
gradient string is invalid paint. No opacity per color (no alpha hex), no blend modes.

### Motion system
- Tracks: props `x,y,w,h,rotation,scale,opacity,draw,along` (`graphics.ts:11`); ≤6 tracks/element (`:69`); 1–8 keys
  per track (`:33-36`); eases `linear,easeInOut,easeOut,spring` (`:8`); `spring` is a fixed closed-form curve
  (`:145`), not physics.
- `t` is normalized 0..1 over the graphic's whole duration (`GraphicView`, `graphics.tsx:304`). Timing therefore stretches
  with narration length; nothing is anchored to seconds or to spoken words.
- No animatable color/fill/stroke width/skew/3D/per-axis scale/transform-origin (rotation/scale always about the center).
- No stagger primitive, no loops other than `alongMode` (`forward|reverse|pingpong|repeat`), no exit choreography.
  Studio compile adds an opacity fade-in (0→1 over first 16%) to every non-group element lacking one when
  `transitions` is on (`compile.ts:147-155`).
- Wire format: `prop:t@v:ease,...;prop:...|mode` parsed by `motionOf` (`semantic.ts:89`); keys sliced to 8, but the
  **number of tracks is not capped** (see robustness).

### Procedural objects (`contracts/src/objects.ts`, `motion-library/src/objects.tsx`)
13 names: train, car, person, building, planet, star, laptop, screen, clock, flask, mirror, lamp, box. Each is 2–12
flat SVG primitives in one fill plus `shade(±40/48)`; one ground-shadow ellipse on car/train. Examples: person = circle
head + one torso path + one arm stroke (`objects.tsx:63-71`); clock = 2 circles + 2 hands; star = one polygon. No
outlines, no texture, no pose, no expression, no articulation/rig, no parts that can be animated independently
(the object is one element). Unknown names render a rounded rect with the name as text (`objects.tsx:20-28`).
Anchors exist for layout (`objects.ts:19-72`) and the SVG viewBoxes are not square (100x70, 60x100 …) while anchors are
fractions of the element box, so anchors only line up if the element's aspect matches.

### Looks (`contracts/src/looks.ts`)
7 looks: editorial, scientific, cinematic, infographic, minimal, product, playful. Each has background, ink, muted,
accent, accent2, surface, radius, shadow, glow, stroke, title/body/label sizes, density. **The renderer uses only
`background`, `ink`, `shadow`** (`graphics.tsx:305-316`); accent/surface/radius/stroke/type sizes/density are prompt
guidance only (`lookGuide`, `design.ts:25`). Default element fill comes from the *style preset* accent, not the look
(`graphics.tsx:134`).

### Backgrounds
Graphic-level `background: transparent|dim|solid` + `color` (`graphics.ts:93-94`). Solid = one flat color or CSS
gradient. Studio ingest forces `transparent`→`solid` (`provider-plan.ts:99`). No environment, no texture, no
parallax layers, no vignette for graphics (`styleLook` is forced false when illustrated, `compile.ts:88`).

### Transitions
Timeline-level only: `none|fade|dipToBlack|flash|whip` drawn at cut joins (`composition.tsx:79-109`) + whole-video
`fadeInOut`. Studio timelines have a single cut (`compile.ts:96`), so `fade` never fires: **scene→scene is a hard cut**
between abutting `<Sequence>`s (`composition.tsx:196-200`); the only softening is the per-element fade-in.

### Camera
None for graphics. `zooms`/`drift` transform only the video `AbsoluteFill` (`composition.tsx:147-178`); graphics are
siblings rendered after it. Studio sets `zooms: []`, `drift: false` (`compile.ts:97-98`). A "camera" can only be faked
by keying x/y/scale on a root group (≤8 keys).

### Layering / depth / effects
- Z-order = array order; children render after the parent body (`graphics.tsx:293-297`). No z-index field, no depth.
- Shadow: `look.shadow` applied as `box-shadow` on rect/ellipse/object **outer box** (`graphics.tsx:149`); the outer box
  has no border-radius, so ellipses and objects get a rectangular shadow (visible as a dark rectangle behind the planet
  in `workspace/demos/showcase/contact-sheet-small.png`).
- Text shadow: dark glow when no look; 1px drop on shadowed looks.
- No CSS filters/blur/glow (`glow` field is always `'none'`), no blend modes, no masks except `clip` rectangle, no
  motion blur, no depth of field, no lighting, no noise/grain.

### Text rendering
Fonts: Heebo (400/500/700/800) and Rubik (500/700/800) only (`fonts.ts`), loaded via `delayRender`. All graphic text
uses `preset.headingFont` (math uses `bodyFont`). Size = `fontSize * min(w,h)` px, min 10 px. `dir` per element;
`align` start/center/end. Overflow is only diagnosed (`motion-diagnostics.ts:89-97`), never fitted.

### Connectors / spatial links (`contracts/src/spatial.ts`)
Grammar (`spatial.ts:14-19`): `attach`, `label`, `connect`, `follow [spread]`. Anchors: 14 named + `u,v` + custom
`anchors` string + object anchors. Resolution is a topological sort with full affine parent matrices
(`resolveElements`, `:262`); invalid links are dropped (`valid:false`). Connectors are straight segments only; no
routing/elbows/curves, no avoidance.

### Limits and where enforced
| limit | value | where |
|---|---|---|
| nodes per graphic (prompt) | 24 | prompt text only, `prompts/studio-plan.md:51` |
| nodes per wire graphic | 32 | `semantic.ts:65` (zod) |
| elements per graphic | 48 | `graphics.ts:101`; truncation in `compileNodes` `semantic.ts:405`; footage path `validate.ts:72` |
| tracks per element | 6 | `graphics.ts:69`; footage path slices (`validate.ts:96`); **studio path does not** |
| keys per track | 8 | `graphics.ts:36`; `semantic.ts:114` |
| values / labels | 8 / 8 (label ≤24 chars) | `graphics.ts:66-67`; `nums()` slices to **12** (`semantic.ts:162`) |
| path length | 1500 chars, SVG commands only | `graphics.ts:63,114,137`; wire `data` max 1500 (`semantic.ts:49`) |
| fill/stroke | 48 chars | `graphics.ts:51-52`; wire fill 80 (`semantic.ts:44`) |
| scenes per provider plan | 12 (and ≥2 illustrated required) | `studio.ts:155`; `provider-plan.ts:122` |
| graphics per plan | 24 | `studio.ts:128`; `ABSOLUTE_MAX_GRAPHICS` `settings.ts:77` |
| particles | 4–24 | `graphics.tsx:265` |
| flow nodes / edges | 6 / 8 | `semantic.ts:269-270` |
| compare items | 3 | `semantic.ts:301` |
| icons | 50 | `icons.tsx` / `ICON_NAMES` |

---

## (b) Data flow

1. **Prompt**: `buildStudioPlanPrompt` (`provider-plan.ts:46`) fills `prompts/studio-plan.md` placeholders
   (`LANGUAGE_NAME, TARGET, WORDS, SCENE_GUIDE, LOOK, INSTRUCTIONS, AUDIENCE, TONE, NARRATION, BUDGET, ICONS, DESIGN,
   SOURCE_NOTE, SOURCE`); template read at `studio-run.ts:225`. Schema = `toStrictJsonSchema(StudioProviderPlanSchema)`.
2. **Provider JSON** → `StudioProviderPlanSchema` (`studio.ts:146`): scenes each with `graphic: AiGraphicWire | null`.
3. **Ingest** `ingestStudioProviderPlan` (`provider-plan.ts:77`): per scene, `compileIncomingGraphic`
   (`semantic.ts:417`) → `compileNodes` (`:400`) → `compileNode` (`:341`) → `GraphicElement[]` via `blankElement`.
   Then `GraphicSchema.safeParse` (`provider-plan.ts:101`); kept only if it contains an "illustrated" element type
   (`:40,102`). **Failures are silently dropped**; <2 graphics throws. Nodes are discarded — `StudioPlan.graphics`
   stores only compiled elements (`studio.ts:128`), so semantic intent is lost after ingest.
   No `sanitizeColor`, no track/values capping, no `fitGraphicsToSafeArea`, no `diagnoseGraphic` here (those live in
   the footage path `validate.ts:43-118`).
4. **Storage**: `studio-plan.json` written by stage `studio_plan` (`studio-run.ts:187`, v2).
5. **Compose** `compileStudioTimeline` (`compile.ts:28`): scene windows from narration durations; `placeGraphic`
   (`:134`) converts seconds→`fromFrame/durationInFrames` (`TimelineGraphic`, `graphics.ts:105`), adds opacity fade;
   captions paged from words (`:180`). `TimelineSchema.parse` (`timeline.ts:58`). Stage `studio_compose` v2.
6. **Review** (optional AI): stills at scale 0.5 (`studio-review.ts:99`); only on repair does it run
   `fitGraphicsToSafeArea` (`:155`).
7. **Render** `studio_render` v2 (`studio-run.ts:407`): `getBundle` (hash of motion-library src + contracts dist +
   remotion version, `remotion.ts:35-83`) → `renderTimelineVideo` (`remotion.ts:98`), h264, scale 1 or 2/3.
8. **Remotion**: `entry.ts` → `RemotionRoot` (`Root.tsx`, `calculateMetadata` from props) →
   `VideoFactoryComposition` (`composition.tsx:111`) → `<Sequence>` per graphic → `GraphicView` (`graphics.tsx:301`):
   `resolveElements(elements, t, w, h)` every frame → recursive `ElementView` DOM/SVG.

Footage path is analogous: `planSchemaForBudget` uses the same `AiGraphicWireSchema` (`plan.ts:134`), `ingestPlan`
compiles, `validateAndRepairPlan` sanitizes/caps/fits/diagnoses.

---

## (c) What fundamentally limits visual sophistication (ranked)

1. **Primitive vocabulary is the only vocabulary.** The model must build every picture from rects/ellipses/straight
   arrows/stretched polyline paths in ≤24 nodes. There are no reusable illustrated assets, characters, environments or
   compositions; the 13 "objects" are clip-art silhouettes of 2–12 flat shapes with no rig. Result: boxes and arrows
   (`still-1.png`, `still-3.png`, `workspace/review-packages/phase-6-illustrated/frame-2.png`).
2. **No camera, no depth, no scene-to-scene transitions.** Graphics never move as a world; scenes hard-cut
   (`compile.ts:96,120` + `composition.tsx:79-99`); no parallax, no push-in, no match cuts. This is what makes it read as
   "slides".
3. **Motion is per-element keyframes on normalized time.** ≤6 tracks × ≤8 keys, 4 eases, no stagger/choreography
   primitives, no beat sync to narration words, no secondary motion (overshoot/settle/follow-through), no exits. The
   model has to hand-author every key; it mostly emits one fade per element.
4. **Rendering surface is CSS divs + flattened polylines.** No gradients on SVG, no filters/glow/blur/grain, no
   lighting/shading, rectangular shadows on round shapes (`graphics.tsx:149`), non-uniform path stretching, path stroke
   unit mismatch (`graphics.tsx:98`). Looks change only 3 values in the renderer (`graphics.tsx:305-316`).
5. **Typography**: two sans fonts, no text animation (word/line reveal, kinetic type), no auto-fit.
6. **Layout is absolute coordinates authored by the model.** Only `flow` (fixed horizontal row) and `compare` have
   any layout logic; no grid/stack/radial layout, no collision avoidance, no auto-framing.
7. **Captions vs graphics** (the reported collision):
   - `Captions` only avoids `overlays` (MotionScenes), never `graphics` (`captions.tsx:35-43`).
   - Caption position: bottom padding `0.24H` for tall, `0.1H` for wide (`captions.tsx:42`); for 9:16 educational,
     font ≈ 67 px, band ≈ y 0.66–0.76. The prompt says "keep labels above the bottom 18%" (`studio-plan.md:24`), i.e.
     it tells the model y<0.82 is safe — which is exactly the 9:16 caption band. `layout.ts:25` knows the real band
     (0.32 tall / 0.2 wide) but `fitGraphicsToSafeArea` runs in studio only inside the AI review-repair path
     (`studio-review.ts:155`), never on ingest.
   - 16:9 captions are tiny (0.062 × 607 × 0.8 ≈ 30 px at 1080p, `captions.tsx:47`).
8. **Robustness drops pictures silently** (studio path only, verified with the dist build):
   - A node with 7+ motion props → `tracks` > 6 → whole graphic fails `GraphicSchema` and is dropped
     (`semantic.ts:93-116` has no track cap; `provider-plan.ts:101-104`).
   - `chart` with raw data of 9–12 numbers → `values` > 8 → dropped (`semantic.ts:162` vs `graphics.ts:66`).
   - `fill` 49–80 chars (wire allows 80) → dropped.
   - Fills/strokes are not sanitized on the studio path: `fill:"url(http://…)"` and `stroke=url(…)` pass schema
     (verified) and `paint()` returns them raw into CSS `background`/`border` (`graphics.tsx:20-27`). The footage path
     sanitizes (`validate.ts:89-90`). Worth fixing for safety (network fetch during render) as well as quality.
9. **Semantic intent is discarded at ingest** (only elements stored), so a better renderer cannot re-interpret old plans.

---

## (d) Rendering a timeline/plan locally to MP4 with zero AI calls

Prereq: `pnpm build:packages` (dist must be current; bundle hash includes contracts `dist`).

- **Studio fixture, full production compile (+ macOS `say` TTS, no AI):** `node scripts/render-studio-fixture.cjs`
  → `workspace/review-packages/phase-6-illustrated/{catalog.mp4,frame-N.png,timeline.json,studio-plan.json}`.
  Uses `ingestStudioProviderPlan(libraryCatalogFixture())` → `compileStudioTimeline` → `getBundle` →
  `renderTimelineVideo` (scale 2/3) → ambient bed mix → mux.
- **Graphics showcase:** `node packages/video-engine/dist/demos/render-showcase.js` → `workspace/demos/showcase/`
  (10 stills + `path-follower.mp4` + contact sheet), timelines from `demos/showcase.ts:57`.
- **Motion demos:** `node packages/video-engine/dist/demos/render.js` → `workspace/demos/` (relativity, water-cycle,
  Hebrew captions; `demos/stories.ts`).
- **Any timeline JSON** (e.g. a project's `studio_compose/<hash>/timeline.json`): in Node,
  `const e=require('packages/video-engine/dist/index.js'); const serveUrl=await e.getBundle('<cacheDir>');
  await e.renderTimelineVideo({serveUrl,timeline,output,scale:2/3,quality:'preview'})`; stills via
  `e.renderTimelineStill({serveUrl,timeline,frame,output,scale})`. Set `timeline.videoSrc=''` for studio.
  For a pure scratch render without touching `workspace/`, copy `workspace/cache/remotion-bundle-<hash>` elsewhere and
  pass it as `serveUrl` (what `scratchpad/render/render-fixture.cjs` does). `getBundle` with a new cacheDir rebundles
  (webpack, `enableCaching:true` → `node_modules/.cache`).
- Web preview: `apps/web` uses `@remotion/player` with the same composition (only `@vf/contracts` + `@vf/motion-library`).

**Measured** (Apple M5, 10 cores, bundle already built, default concurrency), library-catalog fixture, 45 s = 1350
frames, 5 graphics with 8–12 elements:
- compile: < 10 ms
- 5 stills at 2/3 scale: 8.2 s total (includes browser start)
- MP4 720p `preview`: **14.7 s** (≈ 92 fps, ~3× realtime)
- MP4 1080p `final` (crf 18, x264 medium): **16.2 s** (≈ 83 fps)
- whole script incl. 140 MB Chrome download: 55 s wall.
Rendering is cheap today because the scenes are trivial DOM; richer SVG/filters/3D will cost more, but there is a lot of
headroom for fast iteration loops.

---

## (e) Where a richer semantic layer could plug in (backward compatible)

Constraints: saved `StudioPlan` v1 stores `graphics: Graphic[]` (elements only); `Timeline` v2 has `graphics` default
`[]`; `TimelineGraphicSchema` is derived from `GraphicSchema` (`graphics.ts:105`), so optional fields added to
`GraphicSchema` flow to the timeline and the renderer automatically. Remotion bundle hash auto-invalidates on
motion-library/contracts changes; stage versions in `studio-run.ts` (`studio_plan` 2, `studio_compose` 2,
`studio_render` 2) must be bumped per AGENTS.md.

Recommended insertion points, least disruptive first:
1. **New element type(s) rendered by components** — e.g. `type:'rig'|'scene'` with `asset` naming a library
   component and a small typed `params` blob. Add to `GraphicElementTypeSchema` + `ElementView` switch
   (`graphics.tsx:155-291`). Old plans never contain it; resolver already handles boxes/anchors/links, so connectors and
   labels can still attach to rig anchors (extend `objectAnchors`, `objects.ts:76`). This generalizes `object`.
2. **Graphic-level optional fields** on `GraphicSchema` (`graphics.ts:86-102`): `camera` (keyed pan/zoom/rotate over a
   root world group, applied as one transform in `GraphicView`), `environment` (background preset/parallax layers
   replacing the flat `bg`), `transitionIn/Out` (handled in `compile.ts:placeGraphic` by overlapping Sequences, or in
   `composition.tsx`), `beats` (named times in seconds or word indexes, resolved to `t` in `compile.ts` where word
   timings are known). All `.optional()`/`.nullable()` → old plans parse unchanged; `GraphicView` falls back to today's
   behavior when absent (same pattern `look` already uses, `graphics.ts:97`).
3. **Keep the semantic source** — store the wire nodes (or a new `scene` description) next to compiled elements,
   e.g. `Graphic.source?: {...}`, so future renderers can recompile; `compileIncomingGraphic` already passes through
   legacy `elements` (`semantic.ts:419-422`).
4. **Choreography compiler** in `compile.ts` (has narration word timings): expand high-level beats
   ("reveal A then B on word k", stagger, exit) into ordinary tracks, so the renderer contract stays unchanged.
5. **Caption-aware layout**: make `Captions` take `graphics` (or a reserved band from the timeline) and run
   `fitGraphicsToSafeArea` at studio ingest/compose; align the prompt band with `compositionSafeAreas`.
6. **3D**: `@remotion/three` (must be pinned to 4.0.549) + `three`/`@react-three/fiber` would live in
   motion-library (browser-only, allowed). Large dependency and slower renders (WebGL in headless Chrome via
   `--gl=angle`/swangle); better as a later, optional element type than a foundation.
