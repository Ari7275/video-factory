# Phase 7 research: what makes professional animated explainers look professional, and how to build it

Scope: research and spec sketches only. No repository files were changed. All timings assume 30 fps. "fs" means fraction of the frame's short side. Easing values are CSS `cubic-bezier(x1,y1,x2,y2)`.

---

## 0. Why the current output looks like a programmatic presentation (repo evidence)

| Symptom | Evidence |
|---|---|
| Captions collide with graphics | `packages/motion-library/src/composition.tsx:206-207` passes only `props.overlays` to `<Captions>`. `captions.tsx:35-43` moves captions up only for `overlays` with placement `bottom` or type `lowerThird`/`callToAction`. **Graphics (`GraphicView`, composition.tsx:196-200) are never considered.** Graphics also cover the full frame (`graphics.tsx:315` `AbsoluteFill`), and nothing reserves a caption band. |
| One flat plane, no depth | `GraphicView` (`graphics.tsx:301-324`) renders every root element into the same `AbsoluteFill`. There is no layer depth, camera, parallax, focus blur, or atmosphere. The background is one of `transparent`/`dim`/`solid` (graphics.ts:93). |
| "Slide" timing | Element tracks use normalized `t` across the whole graphic (`graphics.tsx:304`). Graphics are timed to the scene window (`video-engine/src/studio/compile.ts:136-142`), while word timings exist only for captions (`compile.ts:53-74`, `studio/align.ts`). Nothing reveals on the narrated word, so everything appears at scene start. |
| Weak motion vocabulary | 4 eases only (`contracts/src/graphics.ts:8`, implementation `:141-147`). There is no anticipation, back-out with tunable overshoot, expo-out, or stagger primitive. The spring is a fixed analytic curve. Tracks are limited to 8 keys and 6 props, with no colour, blur, or skew props. |
| Lighting = a single CSS box-shadow | A `GraphicLook` has `shadow` and `glow` strings (`contracts/src/looks.ts:12-30`). There is no key-light direction, rim light, contact shadow, or shading tones. |
| Objects are silhouettes | `motion-library/src/objects.tsx:63-71`: `person` is a circle plus one path plus one stroke arm. There are about 13 objects (`contracts/src/objects.ts`), each with a single fill and no shade or highlight tones. |
| Scene types are presentation templates | `MotionSceneTypeSchema` (`contracts/src/plan.ts:11-22`) lists hookTitle, keyPoint, bulletList, stat, quote, chapter, lowerThird, keyword, callToAction, illustration. These are all slide archetypes, not environments. |

---

## 1. What the reference genres do (distilled)

- **Kurzgesagt-like flat science explainers** are built from bold, simple flat shapes with a rich but *limited* palette. Every shape has 2-3 tones (base, shade, highlight), and hue-shifted shadows are never pure black. Dark backgrounds carry glowing subjects. Layered environments sit at several depths, and the camera never stops moving (slow drift and push). Small secondary motion runs everywhere: twinkling stars, bobbing particles, breathing characters. Voice-over is recorded first and sets the animation timing (kurzgesagt.org/youtube).
- **TED-Ed-like narrative explainers** use a different illustrator per film but follow the same rules: strong silhouettes, staging (one idea per shot), match cuts between metaphors, and character acting through pose rather than lip-sync.
- **3Blue1Brown-like maths and diagram work** uses a dark field, a small set of semantic colours (each colour *means* one quantity throughout the video), transforms and morphs that keep object identity (an equation term flies to its new place), progressive derivation, and highlights done by boxing a part or dimming the rest. Long holds give "aha" moments.
- **Premium product and motion studios** use a dark "noir" stage, rim-lit hero objects, slow 3D-feeling rotation, light sweeps across surfaces, depth of field, macro push-ins, and type that shares the frame with the product without covering it.
- **Cinematic storytelling** relies on atmospheric perspective (distant planes are lower-contrast and shifted toward the sky colour), vignettes, grain, light shafts, letterboxing, and a motivated camera (push on emotional beats, pull back for reveals).
- **Learning science (Mayer)** supports the same choices. *Temporal contiguity* means showing the graphic when its word is spoken; one summary lists 8 of 8 tests positive, effect size 1.31. *Signaling* means cueing the organization (highlight, dim the rest). *Segmenting* means short chunks. *Coherence* means no decorative noise that competes with the explanation. Together these argue for word-synced reveals and dim-the-rest highlighting as top priorities.

---

## 2. Capability specs

### 2.1 Visual hierarchy
- One focal point per beat. The planner marks each beat's `focus` node id. The renderer gives the focus the highest contrast or saturation and the accent colour, and other nodes the `muted` role.
- Size ratio: hero 3-5x secondary elements. Title 7-9% fs, body 3.5-4.2% fs, labels 2.4-2.8% fs (the current looks have title 0.052-0.07, body 0.032-0.038, which is close).
- Rule: at most 1 accent-coloured element plus 1 accent2 element on screen at once. The validator downgrades extras to `muted`.
- Negative space: content occupies at most 70% of the safe area for `airy` looks (the `density` field already exists).

### 2.2 Layered composition and depth
```
layer: { depth: 'bg'|'far'|'mid'|'subject'|'fg', parallax?: number, haze?: number, blur?: number }
defaults (parallax factor relative to camera move):
  bg 0.10 · far 0.35 · mid 0.65 · subject 1.0 · fg 1.45
atmospheric perspective: colour mixed toward env.skyColor by haze = bg 0.45, far 0.30, mid 0.12, subject 0, fg 0 (fg is darkened 25% instead)
contrast: bg 0.6x, far 0.75x
fg: blurred 6-12 px (at 1080) when acting as framing, opacity 0.9
```
Implementation: wrap each depth in an `AbsoluteFill` with `transform: translate(camX*p, camY*p) scale(1+(zoom-1)*p)`. Use p as above, so near layers move faster (the multiplane principle).

### 2.3 Camera
```
camera track per graphic/shot: { x, y, zoom, rot, focus (depth 0..1), shake }
idleDrift (default ON): zoom 1.00→1.04 across the shot, x drift ±0.6% frame, ease cubic-bezier(0.45,0,0.55,1)
pushIn (emphasis): zoom +0.12..0.25 over 18-24 f, ease cubic-bezier(0.16,1,0.3,1)
slowPush (emotional): zoom +0.08 over 90-150 f, cubic-bezier(0.37,0,0.63,1)
pan/reveal: 45-90 f, cubic-bezier(0.65,0,0.35,1)
whip pan: 6-8 f, cubic-bezier(0.83,0,0.17,1) plus directional motion blur (smear = SVG feGaussianBlur stdDeviation x 20-40, y 0)
rack focus: focus depth moves over 15-24 f; each layer gets blur = k*|layerDepth-focus|, k=10 px at 1080
shake: deterministic noise (seeded mulberry32, already in graphics.tsx:29) amp 0.4-1.0% fs, 10 Hz, exponential decay over 12 f
```
Rule: the camera never stays fully static for more than 60 f. Idle drift is the single cheapest "alive" signal.

### 2.4 Lighting
```
scene.light: { angle: 135 (deg, from top-left), color: '#fff4d6', intensity: 0..1, ambient: role colour }
per shape (auto, from look + light):
  shade: inner offset darkening on the side away from the light: 12-18% luminance, hue shifted +10-20° toward blue/violet
  highlight: 1-2 px stroke-like band on the light-facing edge (rim), light.color at 50-70% opacity
  glow (emissive objects: stars, screens, lamps, energy): SVG blur stdDeviation 0.8-2.5% fs, blend 'screen', opacity 0.5-0.8, pulse ±10% over 60-90 f
gradients: backgrounds are always 2-3-stop gradients (linear 160-200° or radial from light position), never flat.
light sweep (product): a 20% wide white→transparent band at 20° skew crosses the object over 24-36 f, cubic-bezier(0.65,0,0.35,1), opacity 0.25
```
Practical SVG approach: an object's `<g>` gets `clipPath` = its silhouette. A shade layer (the silhouette translated by 4-8% of its size along the light vector, subtracted) and a highlight layer are drawn inside the clip. This is deterministic and cheap, and gives an instant three-tone look for every object.

### 2.5 Shadows
```
contact shadow (anything resting on ground): ellipse under the object, w = 0.9*objW, h = 0.07*objW,
  fill shadowRole at 22-30% opacity, blur 1.2% fs; scale and opacity fall off linearly as the object lifts (height h above ground → scale 1-0.5*h/objH, opacity *(1-h/objH))
drop shadow (cards/UI/product): offset along the light vector 1.2-2% fs, blur 3-4% fs, 25-35% opacity, colour = darkest palette role (not #000)
long shadow (flat-design flavour): optional, 45°, 8-15% object size
```

### 2.6 Atmosphere (one "finish" pass per look)
```
vignette: radial gradient, transparent at 55-60% radius → rgba(0,0,0,0.30-0.55) at 100%
grain: SVG feTurbulence type=fractalNoise baseFrequency 0.75-0.9, numOctaves 2, seed = frame % 8 (deterministic), blend overlay, opacity 0.04-0.08
haze/fog: 1-3 horizontal gradient bands at horizon height, skyColor at 25-45%, drifting 0.2% fs/s
bokeh: 8-20 circles r 1-4% fs, blur 0.6-1.4% fs, opacity 0.08-0.25, drift 0.3% fs/s, seeded
stars: 150-300 points (3 size tiers 60/30/10%), twinkle opacity 0.4-1 sine, period 45-120 f, per-star phase; 3-5 brighter stars get a 4-point cross glow
dust/particles: the existing `particles` element can be reused as an env layer
light shafts: 2-4 skewed rects, gradient white→transparent, opacity 0.06-0.12, blend screen
letterbox: 2.39:1 bars for the cinematic look (already partly present, composition.tsx:208-213)
```
These go in `composition.tsx` as a `<Finish look=…>` layer above graphics and below captions. Grain and vignette sit above everything except captions and UI.

### 2.7 Colour systems
Each look is a palette with semantic roles, not free hex values. The LLM picks *roles*, and the renderer maps them to hex. This prevents off-palette colours and keeps colour meaning consistent, as in 3B1B.
```
roles: skyTop, skyBottom, far, mid, ground, surface, subject, subjectShade, subjectLight,
       accent (attention/hero), accent2 (contrast/secondary), positive, negative, ink, muted, shadow (hue-shifted dark), glow
rules: 60/30/10 (environment/subject/accent); shadows hue-shift toward violet/blue; the darkest tone is never pure black (min L* 6)
semantic binding: plan-level map { "energy": "accent", "matter": "accent2" } kept constant across scenes
```
Suggested packs (mood names, no brand imitation): `deepSpace` (navy #0b1030→#1c2a6b, glow cyan/amber), `warmLab` (cream/teal/coral), `duskCity` (purple→orange gradient, warm windows), `paperEditorial` (the existing editorial look), `productNoir` (#0a0a0c, rim #e9e4da, one accent), `playfulPastel`, `oceanDeep`, `forestMorning`. Each pack needs a WCAG ≥ 4.5:1 check between ink and surface (a unit test).

### 2.8 Flat character rig
```
character: { id, skin: role|hex, hair: 'short'|'long'|'bun'|'curly'|'bald'|'cap', outfit: role, build: 'slim'|'average'|'broad', height: 0.85..1.1 }
parts (SVG groups, pivots in local units): head(neck pivot) · torso(hip pivot) · upperArmL/R(shoulder) · foreArmL/R(elbow) · handL/R · thighL/R(hip) · shinL/R(knee) · footL/R
face: eyes (dot or oval), brows (2 short strokes), mouth from a set { neutral, smile, grin, open, o, frown, flat }
poses (angle tables per joint): idle, point(dir), wave, think (hand to chin), shrug, explain (both palms out), celebrate, surprised, sit, walk(A,B), run(A,B), hold(object anchor)
pose transition: 10-14 f, cubic-bezier(0.65,0,0.35,1); stagger torso→upperArm→foreArm→hand by 2 f each (follow-through); hand overshoots 4-6° then settles over 6 f
idle (always on): breathing torso scaleY 1±0.012, period 90 f; head lags torso by 4 f; blink every 90-150 f (seeded), 4 f long (open→closed 2 f→open 2 f)
walk cycle: 16 f per step at normal speed, body bob 1.5% of height at 2x the step frequency
expressions change in 1-2 f (snap) plus a brow lift 3 f before (anticipation)
action: 'say' gives mouth flap toggling open/neutral on word boundaries when narration words are available (optional, cheap)
```
This stays content-agnostic and non-identifying: there are no likeness parameters beyond generic style knobs.

### 2.9 Expressive movement (the 12 principles, parameterized)
Expose named **motion presets** rather than raw curves. The LLM picks a preset and the renderer owns the numbers.
| Preset | Curve / spring | Frames |
|---|---|---|
| `enter` (default) | expo-out `cubic-bezier(0.16,1,0.3,1)` | 12-18 |
| `enterPop` (overshoot) | back-out `cubic-bezier(0.34,1.56,0.64,1)` or spring {damping 12, stiffness 180, mass 1} | 12-16 |
| `exit` | `cubic-bezier(0.7,0,0.84,0)` (ease-in expo-ish) | 8-10 |
| `move` (A→B) | `cubic-bezier(0.65,0,0.35,1)` | 15-30 |
| `anticipate` (wind-up then go) | `cubic-bezier(0.36,0,0.66,-0.56)` for the wind-up, or back-in-out `cubic-bezier(0.68,-0.6,0.32,1.6)` | 4-6 wind-up + 10-14 |
| `squash` on land/impact | scaleX 1.15/scaleY 0.85 for 3 f, return 6 f with back-out; volume preserved (sx*sy≈1) | 9 |
| `stretch` while fast | scale along velocity 1 + min(0.2, v*k) | continuous |
| `followThrough` | children lag the parent by 2-4 f, overshoot 5-8% | - |
| `stagger` | groups/lists: 2-4 f between siblings (3 default), max total 18 f; order by reading direction (RTL aware) | - |
| `settle` | spring {damping 20, stiffness 200} | ~20 |
| `drift` (secondary) | sine ±1-2% fs, period 60-120 f, seeded phase | continuous |
Add to `GraphicEaseSchema`: `expoOut`, `backOut`, `backIn`, `backInOut`, `sineInOut`, `snap` (step). Add track props `blur`, `skew`, `color` (role index), `fillMix`.

### 2.10 Transitions between beats/scenes
```
cut (default between scenes in the same environment)
matchCut: both scenes declare a node with the same `matchId`; over 12-18 f, interpolate box/rotation/colour (magic move), others crossfade; cubic-bezier(0.65,0,0.35,1)
wipe: directional or radial (iris), 10-14 f, cubic-bezier(0.83,0,0.17,1), optional 1.5% fs accent band on the leading edge
morph: path A → path B; resample both to N=64 points by arc length (deterministic), align start points, 15-24 f
zoomThrough: camera zooms into a target node (×6-10) over 12-18 f with cubic-bezier(0.7,0,0.84,0); next scene starts at zoom 0.25→1 over 15 f expo-out (classic cell→molecule)
push/slide: outgoing and incoming move together 12-15 f
whip: see camera; hide the cut at max blur
dip: existing
```
Rule of thumb: in narrative or explainer content use `matchCut` or `zoomThrough` whenever the next idea is "inside" or "the same thing as" the previous one, and a wipe for "meanwhile" or "on the other hand". Cuts are fine and should be the most common choice.

### 2.11 Progressive disclosure synced to narration
```
node.cue: "w:17" (word index in scene script) | "p:mitochondria" (first occurrence of phrase) | "after:<nodeId>+6f"
resolution: frame = round(wordStart*fps) - lead, lead = 4 f (visual slightly before the word, ~130 ms)
hold: a revealed element stays ≥ max(45 f, 0.35 s per word of its own text)
density limit: ≤ 1 new reveal per 12 f; ≤ 3 simultaneous new items (validator merges or staggers)
```
Word timings already exist (`studio/align.ts`, `compile.ts:53-74`). They only need to be passed to graphic compilation and resolved into track offsets. This is the change that does most to move the output from "slide" to "explainer".

### 2.12 Explanatory devices (as declarative templates)
| Device | Spec |
|---|---|
| `causalChain` | nodes A→B→C; connector draws on (`draw` 0→1, 12 f), then a pulse dot travels (`along`, 10-14 f per hop); target node does `squash` + glow flash (6 f) on pulse arrival; next hop starts on arrival |
| `beforeAfter` | split screen with divider wipe (18-24 f), or same-object state morph; labels "before/after" are role `muted`/`accent` |
| `scaleCompare` | objects in a row with size labels; camera pulls out logarithmically, a constant zoom factor per step (e.g. ×0.33), 30-45 f per step, hold 20 f; tiny objects get a leader-line label |
| `inset` / cutaway | circle magnifier: source dot at an anchor, leader line draws 8 f, circle scales 0→1 enterPop 14 f; content inside is a sub-graphic rendered at its own camera zoom; ring stroke 0.4% fs + drop shadow |
| `focus` (dim-the-rest) | non-focus nodes go to opacity 0.25-0.35 and saturation 0.3 over 8 f; focus gets scale 1.04 and a glow; release over 10 f |
| `annotate` | highlight box or underline drawn on (8 f) around a node/term (3B1B-style); marker colour = accent |
| `counter` / `meter` | count-up 20-40 f with expo-out (parseStat exists in anim.ts) |
| `cycle` / `process loop` | nodes on a ring, a travelling dot loops (alongMode repeat exists) |
| `timeline` | axis draws on, events stagger 4 f, camera pans along |

### 2.13 Typography for video
```
kinetic title: per-word (per-letter for ≤ 12 chars) stagger 2-3 f; each word rises 30%→0 of line height inside a clip mask with expo-out 14 f; optional tracking from +4% → 0
max 2 families: display (heavy, 700-900) + text (500-600); line height 1.05 titles / 1.25 body
line length: ≤ 28 chars vertical, ≤ 42 horizontal
labels with leader lines: anchor dot (0.6% fs) → elbow polyline (stroke 0.25% fs, draw-on 8 f) → label fades in 6 f after the line ends; label side picked by the spatial engine to avoid overlap; text has a 2-4 px halo/plate in surface colour
safe areas: title-safe 90% / action-safe 93% (16:9); vertical 9:16 social UI reserve top 12-14% and bottom 22-30%, right 12% (buttons)
caption band: reserved rectangle (vertical: y 62-78%; horizontal: y 80-92%); graphics must not place text or the focus node there (validator), OR captions relocate (see 3.1)
Hebrew/RTL: stagger order and leader-line direction follow `direction`; never letter-stagger Hebrew (shaping); word-level only
```

### 2.14 Genre strategies
| | Science explainer | Cinematic story | Product reveal |
|---|---|---|---|
| Palette | bright subjects on deep bg, 2 semantic accents | analogous, low saturation, warm/cool contrast for emotion | near-black + one brand-neutral accent, metallic greys |
| Camera | constant drift, zoomThrough between scales | slow push on emotion, wide establishing then close, letterbox | slow orbit/turntable feel (rotation + light sweep), macro push |
| Motion | snappy enterPop, causal chains, stagger | slower (move 30-45 f), fewer overshoots, character acting | very smooth expo/sine, no bounce, precise |
| Devices | inset, scaleCompare, focus, counters | match cuts, silhouettes, light shafts, haze | feature callouts with leader lines, before/after |
| Finish | light grain, stars/particles | vignette 0.5, grain 0.07, haze | vignette 0.4, reflections/floor gradient, bokeh |
| Pacing | new visual every 2-4 s on word cues | shots of 3-6 s, holds | 1 feature per 2-3 s, end on a hero hold ≥ 60 f |

---

## 3. Architecture recommendations (where it plugs in)

### 3.1 Caption collision (fix first, small)
1. Compute per-frame **occupancy** of graphics. The resolved node boxes already exist (`resolveElements` in graphics.tsx:309). Precompute a coarse per-graphic union of text and focus-node boxes at compile time (in video-engine, from the same resolver in contracts/spatial) and store `occupied: {top, bottom}` bands on `TimelineGraphic`.
2. `Captions` receives `graphics` too, and picks `bottom` / `top` / `raised` placement per page (stable per page, never mid-page). Hysteresis: decide at page start.
3. Planner and validator: graphic layouts get a `safeRect` that excludes the caption band when captions are enabled. The validator nudges or scales the layout to fit.
4. Optional: a caption plate (the plate already exists, `plate` prop) automatically turns on when the caption overlaps any graphic node.

### 3.2 Scene kit layer (new, highest leverage)
```
graphic.env: { kit: 'space'|'sky'|'landscape'|'city'|'lab'|'room'|'ocean'|'micro'|'abstractGrid'|'stage', time: 'day'|'dusk'|'night', palette: packId, seed }
graphic.camera: tracks (x,y,zoom,focus) + preset
graphic.finish: { vignette, grain, haze, bokeh, stars } (defaults from look+kit)
nodes gain: depth, role colours, cue, preset, matchId
```
Each kit is a deterministic React/SVG component that renders bg/far/mid/ground layers from the seed. For example, `city` has a gradient sky, 3 skyline strips with hazed colours, window-lights twinkle, and a ground plane with a horizon line at 62%. Kits also expose **anchors** (`ground`, `horizon`, `table`, `sky`, `screen`) so the existing spatial `link` grammar can place objects "on the ground" with automatic contact shadows.

### 3.3 Object library v2
Each object is a multi-part SVG with three tones (base/shade/highlight) taken from roles, a few internal details (windows, panels, screws, labels), named anchors (already in contracts/objects.ts), states (`on/off`, `open/closed`), and small idle animations (screen flicker, wheel spin, flask bubbles). At about 1-2 h per object, 40 objects cover most explainer needs: cell, atom, molecule, DNA, planet, sun, rocket, satellite, tree, house, factory, car, train, phone, laptop, server, chip, battery, bulb, gear, coin, chart-board, book, magnifier, brain, heart, cloud, rain, mountain, wave, fish, bird, microscope, flask, globe, clock, robot, lock, shield, person (rig).

### 3.4 Planner contract changes (compact JSON for the LLM)
The LLM should emit *intent*, not geometry or curves:
```json
{"env":{"kit":"space","palette":"deepSpace"},
 "camera":"drift",
 "beats":[
  {"cue":"p:sun","add":[{"id":"sun","obj":"sun","at":"center","depth":"subject","enter":"enterPop"}]},
  {"cue":"p:Earth","add":[{"id":"earth","obj":"planet","at":"right-third","depth":"subject"}],"camera":"pushIn:earth"},
  {"cue":"p:light takes","device":{"type":"causalChain","from":"sun","to":"earth","label":"8 min"}},
  {"cue":"p:inside","transition":"zoomThrough:earth"}]}
```
The renderer and compiler expand this into the existing element/track graph (contracts/graphics.ts). The validator enforces palette roles, the density limit, the caption-safe rect, one focus, and known kits, objects and presets. AGENTS.md gating applies: new `MotionSceneTypeSchema`/look/graphic fields need prompt, validator, renderer, a stage version bump in `apps/api/src/pipeline/stages.ts`, and a CONTENT_CREATION_GUIDE.md update.

---

## 4. Quality leap per implementation hour (ranked)

| # | Capability | Est. effort | Why |
|---|---|---|---|
| 1 | **Caption-safe layout** (3.1) | 0.5-1 d | Removes the most visible defect. Collision is a correctness problem. |
| 2 | **Finish pass** per look: gradient bg, vignette, grain, glow, soft drop/contact shadows | 1 d | Touches every frame. Changes the look from "web slide" to "film". |
| 3 | **Motion presets + richer easing + stagger** (2.9) | 0.5-1 d | Cheap. Makes the motion feel deliberate. Also gives the LLM fewer knobs and fewer mistakes. |
| 4 | **Camera + depth layers + idle drift** (2.2/2.3) | 1-2 d | Parallax is the strongest depth cue for the cost. |
| 5 | **Word-cue reveals** (2.11) | 1-2 d | Strongest support from learning research. Timing data already exists. |
| 6 | **Scene kits** (space, sky/landscape, city, lab, room, micro, abstractGrid, stage) | 3-5 d for 8 kits | Replaces empty backgrounds with worlds, and works with parallax and finish. |
| 7 | **Three-tone shading + light direction** for objects | 1-2 d framework + per object | Makes flat illustration read as "designed". |
| 8 | **Devices**: focus/dim-the-rest, inset, causalChain, scaleCompare, annotate | 2-3 d | Explanatory power. Templates keep LLM output small. |
| 9 | **Object library v2** (40 objects) | ~1 wk | Content coverage. |
| 10 | **Character rig + pose library** | 4-6 d | Big leap for story genres. Content-agnostic as long as it is used only when planned. |
| 11 | **Transitions**: matchCut, zoomThrough, morph, wipe/iris | 2-3 d | Continuity between beats, which is the "cinematic" feeling. |

Items 1-5 (about 5-7 days) give most of the perceived improvement without new art. Items 6-7 are where the work stops being presentation-like and becomes illustration.

---

## 5. Verification ideas
- Add a render-still regression set: one still per kit × look × aspect, compared by eye. Add a unit test that caption and graphic text boxes never intersect, using the resolver plus `captionBand(aspect)`.
- Determinism: all noise, grain and bokeh must be seeded from `(graphic.seed, frame)`, with no `Math.random`. graphics.tsx already uses mulberry32 (line 29).
- Performance: SVG blur filters are expensive in Chromium renders. Cache static env layers, and limit blur to ≤ 6 filtered layers per frame.

## Sources
- Kurzgesagt process: https://kurzgesagt.org/youtube/
- Kurzgesagt-style palette sampling (fan recreation): https://dev.to/moniet/kurzgesagt-earth-a-css-recreation-23b3
- Skillshare "Motion Graphics with Kurzgesagt": https://www.skillshare.com/en/classes/motion-graphics-with-kurzgesagt-part-1/631970755
- Material motion duration & easing: https://m1.material.io/motion/duration-easing.html
- Microsoft Fluent timing and easing: https://learn.microsoft.com/windows/uwp/design/motion/timing-and-easing
- Animation standards (overshoot debate): https://raw.githubusercontent.com/emilkowalski/skills/main/skills/review-animations/STANDARDS.md
- Easings reference: https://www.shadcn.io/easings
- Mayer principles (UNH summary): https://www.unh.edu/teaching-learning-resource-hub/sites/default/files/media/2023-06/itow-research-based-principles-for-designing-multimedia-instruction-mayer.pdf
- Mayer 2020 principles: https://ugc.futurelearn.com/uploads/files/7d/d6/7dd6188d-c343-4311-b064-ac98d2c95abc/Multimedia_Principles._R._E._Mayer__2020.pdf
- 3Blue1Brown Manim workflow: https://www.3blue1brown.com/lessons/manim-demo/
- BBC subtitle guidelines summary: https://clevercast.com/bbc-subtitling-guidelines ; BBC R&D on dynamic subtitle positioning: https://lists.w3.org/Archives/Public/public-tt/2016Sep/0006.html
- Clearcast on placing text relative to graphics: https://help.clearcast.co.uk/en/article/clearcast-subtitling-style-guidance-for-tv-ads
- Parallax / multiplane: https://contently.com/2014/05/14/how-to-transform-your-content-with-a-parallax-shift/ ; Adobe layer depth: https://helpx.adobe.com/be_en/animate/desktop/using/layer-depth.html

Cubic-bezier values are the standard named curves (easeInOutCubic, expo-out, back-out/in/in-out, sine-in-out, quint-in-out). They are well-known defaults rather than taken from any one studio. Studio-specific practice (Kurzgesagt, TED-Ed, product studios) is summarized from general knowledge and public process notes. No studio publishes its internal specs.
