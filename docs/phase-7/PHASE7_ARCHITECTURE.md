# Phase 7 architecture — visual excellence (authoritative design for all implementers)

Repo: /Users/arivainer/Projects/video-factory. Read AGENTS.md. Baseline evidence and audits live in
`/private/tmp/claude-501/-Users-arivainer-Projects-video-factory/6906a5f2-9942-4153-a8ae-7536f2898701/scratchpad/reports/`
(baseline-gravity.md, baseline-physiology-en.md, baseline-other.md, audit-renderer.md, audit-captions.md,
audit-review.md, research-motion.md). Read the ones relevant to your task.

## Goals (from the user's Phase 7 brief)
Videos must look professionally animated, not like programmatic slides; animations must communicate;
captions must never collide with important content; review/repair must be evidence-based and cheap. No new
runtime AI calls during development. Keep everything deterministic, declarative, secure (never execute AI code),
backward compatible with saved plans/timelines, content-agnostic (no hard-coding gravity/robots/massage).

## Core idea
Keep the existing declarative element graph (GraphicElement + tracks + spatial links) as the low-level IR.
Add a **richer semantic layer that compiles into / is rendered from compact declarations**:

1. **Stage (environment)** per graphic: `stage = { kit, time, seed, horizon, palette }` rendered as layered
   background (sky/far/mid/ground) with parallax under camera. Kits are generic: `space, sky, landscape, city,
   interior, lab, ocean, underwater, micro (cellular/tissue field), abstract, studio (product sweep), night-city, desert, forest`.
2. **Camera** per graphic: keyframed `x, y, zoom, rot` (focus point in frame fractions, zoom >= 1) + optional `shake`.
   Applied to the world; elements/stage layers get parallax from `depth`.
3. **Finish** per graphic: `vignette, grain, haze, glow, light` (light direction deg). Defaults derived from look+kit.
4. **Illustrated object library v2**: `object` elements draw detailed multi-part, 3-tone shaded SVG illustrations
   with gradients, rim light, internal detail, optional `variant` and `state`, built-in idle animation. Objects never
   distort: element `aspect` (intrinsic) is honored (fit-inside, centered). Many new generic assets.
5. **Characters**: new element type `character`. Articulated rig (head, torso, upper/lower arms & legs, hands, feet,
   face with eyes/brows/mouth). Body kinds `human`, `robot`, `creature`. Pose keyframes (named poses) and
   expression keyframes, automatic blink + breathing idle, walk/run cycles when moving. **Persistent identity**:
   a plan-level `cast` defines each character (id, body kind, palette, features); scenes reference `asset=<castId>`.
6. **Choreography**: per-element motion presets compiled/evaluated deterministically: `enter`, `exit`,
   `emph` (emphasis), `idle`, each optionally anchored to a **cue** (a phrase of the scene's narration). Cue times are
   resolved from aligned word timings at compose time. Presets include anticipation, overshoot, follow-through,
   stagger. Evaluation lives in `contracts` so the renderer, collision checker and diagnostics see identical motion.
7. **Transitions between scenes**: per graphic `transition` = `cut|fade|push|zoom|iris|wipe|match` with overlap.
8. **Focus device**: per graphic `focus` list: `{ target, from(cue|t), to(cue|t) }` dims/blurs everything except the
   target cluster (progressive disclosure, "dim the rest").
9. **Single authoritative safe-area + text metrics** in contracts; captions laid out per page with a chosen anchor
   (`bottom|top|raised`) computed at compose time from real collisions. Collision detection samples every few frames
   over the whole animation using the same resolver (incl. camera, choreography, aspect) and measured text.

## Contract (packages/contracts) — exact additions (all OPTIONAL so old plans/timelines parse unchanged)

### graphics.ts
- `GraphicElementTypeSchema` += `'character'`.
- `GraphicTrackPropSchema` += `'zoom'` is NOT added to elements; camera has its own tracks (below).
- Track caps: `tracks.max(6)` -> `max(10)`, keys `max(8)` -> `max(12)`. Elements per graphic `max(48)` -> `max(80)`.
- `GraphicElementSchema` optional fields:
  - `depth?: number` (−1 far .. 0 subject plane .. +1 near foreground). Default 0. Parallax factor = 1 + 0.35*depth
    relative to camera translation; depth < −0.5 gets slight blur/haze in renderer.
  - `aspect?: number | null` intrinsic width/height ratio. When set, renderer and resolver fit the largest box of
    that aspect inside the element box, centered (anchors and `frame` bounds use the fitted box).
  - `role?: 'subject' | 'support' | 'label' | 'decor'` importance for collision detection and focus.
  - `variant?: string | null` (max 24) object/character variant (e.g. planet `earth`, `moon`).
  - `state?: string | null` (max 24) object state (e.g. `open`, `on`, `contracted`).
  - `poses?: { t: number; pose: string; ease: GraphicEase }[]` (max 12) character pose keys.
  - `expressions?: { t: number; face: string }[]` (max 12) character expression keys.
  - `colors?: { t: number; fill: string }[]` (max 8) animated fill (hex only), interpolated in RGB.
  - `choreo?: { enter?: Cue; exit?: Cue; emph?: Cue[] (max 3); idle?: IdlePreset | null }` where
    `Cue = { preset: string; at: number; cue?: string | null; dur?: number | null; stagger?: number | null }`.
    `at` is scene-normalized t (0..1) used directly when `cue` is null or unresolved; the compose step rewrites `at`
    from the cue's word time. `dur` in seconds (default per preset). (`stagger` lets a group stagger its children.)
- `GraphicSchema` optional fields:
  - `stage?: { kit: StageKit; time?: 'day'|'dusk'|'night'|null; seed?: number; horizon?: number|null; palette?: string|null } | null`
  - `camera?: { tracks: { prop: 'x'|'y'|'zoom'|'rot'; keys: {t,v,ease}[] }[]; shake?: number|null } | null`
  - `finish?: { vignette?: number; grain?: number; haze?: number; glow?: number; light?: number } | null`
  - `transition?: { kind: 'cut'|'fade'|'push'|'zoom'|'iris'|'wipe'|'match'; dur?: number|null } | null` (dur seconds)
  - `focus?: { target: string; from: number; to: number; cue?: string|null; cueEnd?: string|null }[]` (max 6)
  - `cues?: { id: string; phrase: string; t?: number | null }[]` (max 12) phrases from the scene narration.
  - `intent?: { understand: string; change: string; takeaway: string } | null` (planner reasoning, each max 200)
  - `source?: unknown` reserved (do not use yet).
- `TimelineGraphicSchema` inherits. Add optional `leadInFrames?: number` (overlap for transitions).

### New module contracts/choreography.ts (pure)
- `MOTION_PRESETS`: enter: `fade, rise, drop, pop, grow, draw, wipe, slideL, slideR, unfold, zoomIn, typewrite`;
  exit: `fade, sink, shrink, slideL, slideR, zoomOut`; emph: `pulse, shake, glow, nudge, bounce, flash`;
  idle: `bob, float, sway, spin, breathe, twinkle, drift, pulse`.
- `evaluateChoreo(el, tSec, sceneSec) -> { dx, dy (fractions of own box), scale, rot, opacity (multiplier), draw (multiplier), glow }`.
  Uses springy/back eases with anticipation (small counter-motion ~8% before enter), overshoot (~6–10%),
  settle; deterministic. Default durations: enter 0.6s, exit 0.45s, emph 0.7s. Before `enter.at` the element is hidden
  (opacity 0) — unless no enter preset. After exit it is hidden.
- `cameraAt(graphic, t) -> { x, y, zoom, rot }` (defaults x .5 y .5 zoom 1 rot 0, + deterministic shake).
- `applyCameraToPoint(...)`, `parallaxFactor(depth)`.
- `resolveCueTimes(graphic, words: {text,start,end}[], sceneStartSec, sceneDurSec)` — normalized fuzzy phrase match
  (case/diacritic/punctuation-insensitive, Hebrew-safe), returns map id->t; unresolved cues keep given `t` or are spread.

### spatial.ts
- `resolveElements(elements, t, width, height, opts?: { sceneSec?: number; camera?: CameraState; })`:
  incorporate `aspect` fit, choreography transforms (opacity multiplies, dx/dy/scale/rot add to local transform),
  and (when opts.camera given) world camera + parallax so `frame` bounds are what the viewer sees. Old callers
  without opts keep old behavior apart from aspect/choreo (which old plans never set).

### semantic.ts (provider wire) — keep the wire compact
- Node `style` new keys: `depth`, `role`, `variant`, `state`, `aspect`, `lead` (label leader line 1/0).
- Node `motion` new segments (same `;`-separated string): `enter=pop@0.2` or `enter=pop@c2` (cue id) with optional
  `/0.8` duration: `enter=rise@c1/0.7`; `exit=fade@0.95`; `emph=pulse@c3`; `idle=bob`; `pose=stand@0,reach@c2,...`;
  `face=neutral@0,surprised@c2`; `color=#22d3ee@0,#f43f5e@c3`; `stagger=0.08` (group: children enter staggered).
  `@cN` refers to cue N of the graphic's `cues` array (1-based). Track syntax unchanged.
- New node kind `character` (asset=cast id via `data=cast=<id>` or style `asset=`).
- Wire graphic new fields (strict JSON-schema friendly, all required but nullable): `stage` (string bag
  `kit=city;time=dusk;seed=3;horizon=0.72`), `camera` (string `x:..;y:..;zoom:..|shake=0.2`), `finish` (bag or null),
  `transition` (bag `kind=fade;dur=0.6` or null), `focus` (string `target@c1-c3|target2@0.5-0.9` or null),
  `cues` (array of strings max 8), `intent` (object understand/change/takeaway strings).
- Plan-level wire: `cast: [{ id, body: 'human'|'robot'|'creature', name, palette: 'skin=#..;hair=#..;outfit=#..;accent=#..', features: 'hair=short;glasses=1;...' }]` (max 4).
- Node budget: wire max 32 nodes (unchanged); compiled elements up to 80.

### studio.ts / timeline.ts
- `StudioPlanSchema` += `cast?: CastMember[]` default []. `TimelineSchema` += `cast?: CastMember[]` default [].
- `CaptionPageSchema` += optional `layout?: { anchor: 'bottom'|'top'|'raised'; lines: 1|2 }`.
- `StudioProviderPlanSchema` += `cast`, wire graphic fields above. Allow empty spokenText when narration is none.

### safe-area.ts + text-metrics.ts (+ font-metrics.generated.ts) — see audit-captions.md §7 for signatures
One source of truth for caption geometry, safe areas (title, content, caption, platform), prompt text
(`describeSafeAreas`), caption pagination by measured width (max 2 lines), caption page rects per anchor.

## Rendering (packages/motion-library)
- graphics.tsx: `GraphicView` = Stage (layers, parallax) -> World (camera transform) -> elements (choreo, depth
  parallax) -> Focus dimming -> Finish (vignette/grain/haze/glow). Transitions handled with `leadInFrames`.
- SVG paint: gradients through `<defs>` (linear/radial) for path/object/character/icon; never pass CSS gradient
  strings to SVG attributes. Shadows follow shapes (`filter: drop-shadow`) and contact shadows on ground.
- `fill: null` on rect/ellipse with a stroke = no fill (outline only). Ellipse/ring drawn as SVG ellipse.
- Arrows: arrowhead grows with draw; curved connectors optional (`style curve=0.3`).
- New folders: `motion-library/src/stage/` (kits, finish), `motion-library/src/library/` (objects v2),
  `motion-library/src/character/` (rig, poses, faces). Keep motion-library free of Node APIs. Seeded randomness only.

## Compose (packages/video-engine/src/studio/compile.ts)
- Resolve cues from words -> write `cues[].t`, `choreo.*.at`, `poses/expressions/colors/focus` cue times.
- Scene transitions: compute `leadInFrames` overlaps.
- Captions: `paginateCaptions` (preset-aware, never crosses scene boundaries, max 2 lines), then per-page anchor
  from collision detection; pages respect captions-off (operation honored in studio).
- Preflight (zero AI): collision detection + deterministic correction ladder (caption anchor -> move coherent cluster
  -> scale graphic into content rect -> reflow text -> report), diagnose, contrast, out-of-frame, blank checks.
  Output a machine-readable `preflight.json` with remaining issues (fed into AI review as `{{ISSUES}}`).

## Review/repair (apps/api)
See audit-review.md "Recommended change list". Digest instead of `.slice`, forbid commands, rollback when
verification fails, scoped suppression, risk-driven sampling, real windows, per-finding verification,
zero-AI rerender endpoint with `review: 'none'|'deterministic'|'ai'`, cache inputs + stage version bumps.

## Stage versions
Bump `studio_plan`, `studio_compose`, `studio_review`, `studio_render` versions in apps/api/src/pipeline/studio-run.ts
and any footage stages whose outputs change.

## Non-negotiables
- Content-agnostic, gated by operations; no executing AI output; sanitize colors/paths; seeded randomness only;
  Remotion packages same exact version (4.0.549) if any added; update CONTENT_CREATION_GUIDE.md for user-visible changes.
