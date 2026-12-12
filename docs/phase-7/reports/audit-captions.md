# Audit: caption geometry and safe areas (Phase 7, read-only)

Repo: `/Users/arivainer/Projects/video-factory` at `331b194`. No repo files were modified.
Evidence scripts (pure Node, they read the fontsource WOFF files in node_modules):
- `/private/tmp/claude-501/-Users-arivainer-Projects-video-factory/6906a5f2-9942-4153-a8ae-7536f2898701/scratchpad/scripts/woff.mjs` (a minimal WOFF1 reader: head, hhea, hmtx, cmap fmt 4, OS/2)
- `/private/tmp/claude-501/-Users-arivainer-Projects-video-factory/6906a5f2-9942-4153-a8ae-7536f2898701/scratchpad/scripts/measure.mjs` (font metrics)
- `/private/tmp/claude-501/-Users-arivainer-Projects-video-factory/6906a5f2-9942-4153-a8ae-7536f2898701/scratchpad/scripts/plates.mjs` (caption plate bounds for every preset and both aspects)
- `/private/tmp/claude-501/-Users-arivainer-Projects-video-factory/6906a5f2-9942-4153-a8ae-7536f2898701/scratchpad/scripts/worst.mjs` (worst-case wrapping)

## 1. Every place a caption or safe-area number is defined or assumed

| # | File:line | Value | Aspect | Used by |
|---|---|---|---|---|
| 1 | `packages/motion-library/src/captions.tsx:34` | `tall = height > width` | all | renderer |
| 2 | `captions.tsx:42` | bottom padding `0.24*H` (tall), `0.10*H` (wide) | 9:16, 4:5 / 16:9, 1:1 | renderer (what is actually drawn) |
| 3 | `captions.tsx:43` | bottom-overlay active: tall `0.47*H`, or `0.13*H` if a center overlay is also active; wide `0.32*H` | all | renderer, footage only (studio has no overlays when illustrated) |
| 4 | `captions.tsx:35-40` | caption avoidance considers `overlays` only (placement bottom, lowerThird, callToAction, center). Graphics are never passed in. | all | renderer |
| 5 | `captions.tsx:47` | `fontSize = ratio * min(W, 0.5625*H) * (tall ? 1 : 0.8)` | all | renderer |
| 6 | `captions.tsx:54` | `maxWidth: 88%` | all | renderer |
| 7 | `captions.tsx:55-57` | plate: padX `0.7f`, padY `0.28f`, radius `0.35f`; no plate: padX `0.06*W`, padY 0 | all | renderer |
| 8 | `captions.tsx:60-62` | `maxHeight = 1.18f * 2.3`, `overflow: hidden`, `lineHeight 1.18` | all | renderer |
| 9 | `captions.tsx:63` | enter scale `0.82..1` (spring, may overshoot slightly) | all | renderer |
| 10 | `captions.tsx:91,98,100` | token margin `0.13f` each side, box padding `0.14f`, active pop scale `1+0.06*motion` | all | renderer |
| 11 | `composition.tsx:187-193` | darkening gradient bottom 38% when `styleLook && captions.enabled` | all | renderer |
| 12 | `composition.tsx:207` | `plate = !props.videoSrc` (studio: always plate; footage: never) | all | renderer |
| 13 | `composition.tsx:136,209-213` | letterbox bars `0.06*H` drawn above captions (cinematic, wide, styleLook) | 16:9 | renderer |
| 14 | `packages/contracts/src/presets.ts:48,68,88,108` | `fontSizeRatio` educational 0.062, cinematic 0.045, minimal 0.05, energetic 0.072; maxWords 4/6/5/3; maxChars 26/38/32/20; energetic uppercase + box | all | renderer + footage pager |
| 15 | `presets.ts:123-126` | `captionDensityFor`: r>1.3 -> 1.6, r>0.9 -> 1.2, else 1 | all | footage pager |
| 16 | `packages/video-engine/src/timeline/captions.ts:58-61` | soft/hard words and chars per page: `soft*1.7` hard chars, `max(soft+3, soft*1.8)` hard words, 0.45 s pause | all | footage pages |
| 17 | `captions.ts:133-165` | SRT: 84 chars per cue, split at 42 chars into 2 lines | all | SRT (both workflows) |
| 18 | `packages/video-engine/src/studio/compile.ts:180-209` | studio pages: 42 chars, 8 words, sentence end. Ignores the preset and density entirely. | all | studio pages |
| 19 | `packages/video-engine/src/planning/layout.ts:23` | `tall = height > width * 1.05` | all | planning/validation |
| 20 | `layout.ts:24-25` | margin 0.06; caption band height: captions on `0.32` (tall) / `0.20` (wide); off `0.10` / `0.06` | all | footage prompt, validation, review repair, studio review repair |
| 21 | `layout.ts:27` | graphic area `y 0.06 .. caption.y-0.02` (min h 0.28) | all | footage prompt |
| 22 | `layout.ts:31-33` | title `0.14`/`0.16`; social `y 0.84..1.0` (tall) / `0.90..1.0` (wide); footage rect | all | footage prompt only (text) |
| 23 | `layout.ts:63` | time samples `[0, 0.35, 0.7, 1]` | all | fit pass |
| 24 | `layout.ts:97` | fit limit `caption.y - 0.012` (tall: 0.668; wide: 0.788) | all | fit pass |
| 25 | `layout.ts:108,117,130` | opacity < 0.15 ignored; tolerance 0.004; unresolved threshold 0.02 | all | fit pass |
| 26 | `prompts/studio-plan.md:24` | "Keep labels and important marks above the bottom **18%**" (= y <= 0.82) | all | studio planner |
| 27 | `apps/api/src/pipeline/studio-review.ts:246` | repair prompt: "bottom 18%" hard-coded | all | studio repair |
| 28 | `studio-review.ts:155` | fit pass with `captions: true` hard-coded and timeline dims | all | studio repair (only when a repairable finding exists) |
| 29 | `apps/api/src/pipeline/stages.ts:444` + `planning/prompt.ts:119,177` | footage prompt safe areas from **source** probe dims, captions on when mode `!== 'off'` (auto counts as on) | all | footage planner |
| 30 | `stages.ts:605-608` + `planning/validate.ts:393,108` | footage validation fit uses **source** dims (`probe.video`) and resolved `ops.captions` | all | footage validation |
| 31 | `stages.ts:1199` | review fit uses **output** dims (`outputDimsOf`) | all | footage repair |
| 32 | `stages.ts:1220` | footage repair prompt: "caption band described to the planner" (no numbers) | all | footage repair |
| 33 | `packages/video-engine/src/timeline/build.ts:28,32` | `tall = height > width*1.2`; bottom overlays moved to center when tall and captions on | tall | footage motion specs |
| 34 | `planning/motion-diagnostics.ts:91` | text width estimate `chars * size * 0.42` vs box `w*1.25`, single line only | all | footage validation |
| 35 | `CONTENT_CREATION_GUIDE.md:199,361,438,497,540` | "bottom 18 percent", "Studio captions are on even if the operation switch says Off" | docs | users |
| 36 | `prompts/edit-plan.md:33,39-40`, `prompts/repair-patch.md:13,21` | `{{SAFE_AREA}}` placeholders, "keep text out of the caption band" | all | footage planner/repair |

Three different "tall" thresholds: `captions.tsx:34` (H>W), `layout.ts:23` (H>1.05W), `build.ts:28` (H>1.2W). They agree for the four fixed aspects but disagree for `source` aspects between 1.0 and 1.2 (for example 1080x1200 source: the renderer treats it as tall, the validator does, the overlay mover does not).

## 2. The exact inconsistencies

1. **The studio prompt describes the wrong band, and the error is worst in portrait.** The studio planner is told captions sit in the bottom 18% (`y > 0.82`, `studio-plan.md:24`). The renderer puts the studio plate at `y 0.642..0.760` (9:16, 2 lines). The plate is entirely **above** the band the model was told to avoid, and the bottom 0.76..1.0 is empty. A label that obeys the prompt at `y 0.70..0.80` lands directly on the caption plate. This is the main cause of the collisions in studio videos.
2. **The layout band (0.32 => top 0.68) is too small for the actual 2-line plate.** The fit limit is `0.668` (`layout.ts:97`). The actual 2-line plate tops in 9:16 are educational 0.658, energetic 0.642, minimal 0.678, cinematic 0.686. Educational and energetic still collide after a "successful" fit. In 16:9, band top 0.80 vs energetic 2-line plate top 0.805: OK by 0.5%.
3. **Three sources of truth.** prompt 18% (studio), `layout.ts` 32%/20% (footage prompt and every fit pass), `captions.tsx` 24%/10% padding plus font-derived height (rendering). None imports another.
4. **Studio never runs the fit pass during planning.** `fitGraphicsToSafeArea` runs only in `studio-review.ts:155`, only when the AI review returns a repairable finding and autoRepair and the intelligence profile allow repair. Offline planning (`brief.planning !== 'provider'`, `studio-review.ts:86`) never fits anything. Footage runs it in validation (`validate.ts:108`).
5. **Footage planning/validation uses source dims, not output dims.** `stages.ts:444` and `stages.ts:605` pass `probe.video.width/height`. A 1920x1080 source rendered at 9:16 is planned and validated with landscape bands (0.20, limit 0.788) and rendered with portrait captions (plate top ~0.66). Only the review repair (`stages.ts:1199`) uses output dims.
6. **The footage prompt treats `auto` as captions on** (`prompt.ts:119,177`: `!== 'off'`), while validation uses the resolved operation. Harmless in direction (more conservative) but the two disagree.
7. **Captions ignore graphics completely.** `captions.tsx:35-43` only looks at `overlays`. In studio `overlays` is `[]` whenever graphics exist (`compile.ts:99-100`), so the caption position is always the fixed 0.24H/0.10H.
8. **Questionable overlay rule.** `captions.tsx:43`: with a bottom overlay **and** a center overlay, tall captions drop to `0.13*H` (plate bottom at 0.87H, inside the layout.ts social/platform band 0.84..1.0). With a bottom overlay alone they jump to `0.47*H` (mid-frame).
9. **Studio pages ignore the preset.** `compile.ts:203` uses 42 chars/8 words for every style. Energetic is designed for 3 words/20 chars. Footage uses `buildCaptionPages` with preset and density. So studio and footage captions differ for the same style.
10. **Third line is clipped, and preview differs from render.** `maxHeight = 2.714f` with `overflow:hidden` (`captions.tsx:60-61`). Remotion render has no CSS reset (content-box). The web Player inherits Tailwind v4 preflight (`apps/web/src/index.css:1`, `box-sizing: border-box`). Results:
    - Render, plate (studio): the clip edge sits at `2.714f + 0.56f`. 0.634f of a 3rd line shows, which is about 62% of the cap height (Heebo capH 0.711 em, baseline at 0.903f in a 1.18f line). A visibly cut line.
    - Render, no plate (footage): 0.354f of line 3 visible, about the top 23% of capitals.
    - Preview (border-box): `maxWidth 88%` and `maxHeight` include padding. The plate is narrower in the Player than in the MP4 and wraps differently.
    Three lines happen in practice: energetic 9:16 studio page "photosynthesis converts sunlight into" -> 3 lines; "international communication requirements" -> 3 lines (`worst.mjs`). A single inline-block word wider than the content box cannot wrap and is clipped horizontally.
11. **Landscape captions are small.** `captions.tsx:47` with `tall=false` multiplies by 0.8 and caps by `0.5625*H`: educational 30 px on 1080p (2.8% of H), cinematic 22 px. 1:1 uses the same 486 px base (30 px). Broadcast-style captions are typically 4.5 to 5.5% of H.
12. **Plate spans almost the full width in portrait.** Content-box: `0.88W + 1.4f` = 1044 px of 1080 (18 px side margin) for educational, 1059 px for energetic (10 px margin). That can only happen for wide pages, but it overrides any side safe margin (layout.ts says 0.06).
13. **Text measurement differs everywhere.** Graphics text: `diagnoseGraphic` uses 0.42 em/char, single line (`motion-diagnostics.ts:91`). Actual 800-weight averages: Heebo Latin lowercase 0.454 em, uppercase 0.567, Hebrew 0.498; Rubik Latin lowercase 0.511, uppercase 0.601, Hebrew 0.498; space Heebo 0.250, Rubik 0.200 (`measure.mjs`). Graphics text renders with `whiteSpace: pre-wrap`, vertically centered, `overflow: visible` (`graphics.tsx:156-175`), so wrapped text overflows the box **above and below** it. The fit pass measures the element box, not the text.
14. **The studio repair drops caption findings too eagerly.** `studio-review.ts:162`: once any label was moved, every finding that mentions overlap/caption/collision/band is treated as resolved, even if `fitted.unresolved` is not empty or a different element caused it.

## 3. Rendered caption plate bounds (from `plates.mjs`)

Formula: `f = ratio * min(W, 0.5625H) * (tall?1:0.8)`; line = 1.18f; plate height = lines*1.18f + 0.56f; no-plate height = lines*1.18f; plate bottom edge = H - bottom padding (9:16: 1459.2 px = 0.76H; 16:9: 972 px = 0.90H). Plates are centered horizontally and shrink to the text width. Max width shown is for render (content-box).

### 1080x1920 (bottom edge y=1459.2)

| preset | f px | 1 line plate (studio) y | 2 line plate y | 1 line no plate (footage) | 2 line no plate | max plate width |
|---|---|---|---|---|---|---|
| educational 0.062 | 66.96 | 1342.7-1459.2 (0.699H) | 1263.7-1459.2 (0.658H) | 1380.2 (0.719H) | 1301.2 (0.678H) | 1044 (x 18..1062) |
| cinematic 0.045 | 48.60 | 1374.6 (0.716H) | 1317.3 (0.686H) | 1401.9 (0.730H) | 1344.5 (0.700H) | 1018 |
| minimal 0.050 | 54.00 | 1365.2 (0.711H) | 1301.5 (0.678H) | 1395.5 (0.727H) | 1331.8 (0.694H) | 1026 |
| energetic 0.072 | 77.76 | 1323.9 (0.690H) | 1232.1 (0.642H) | 1367.4 (0.712H) | 1275.7 (0.664H) | 1059 (x 10..1069) |

Typical 37 to 40 character studio pages wrap to **2 lines** in portrait for educational, energetic and (Hebrew) minimal/cinematic.

### 1920x1080 (bottom edge y=972)

| preset | f px | 1 line plate y | 2 line plate y | 1 line no plate | 2 line no plate |
|---|---|---|---|---|---|
| educational | 30.13 | 919.6 (0.851H) | 884.0 (0.819H) | 936.4 | 900.9 |
| cinematic | 21.87 | 933.9 (0.865H) | 908.1 (0.841H) | 946.2 | 920.4 |
| minimal | 24.30 | 929.7 (0.861H) | 901.0 (0.834H) | 943.3 | 914.7 |
| energetic | 34.99 | 911.1 (0.844H) | 869.8 (0.805H) | 930.7 | 889.4 |

In 16:9 pages almost never wrap (widest studio page about 507 to 787 px of 1690). Footage pages with density 1.6 reach about 950 px.

## 4. How "captions disabled" flows

**Footage.** `settings.operations.captions` (`auto|on|off`, `contracts/src/settings.ts:58-62`) -> `resolveOperations` (`validate.ts:~150`, off -> false, on -> true, auto -> planner) -> forced false when there is no speech or transcription is off (`validate.ts:179-181`) -> `build.ts:124` builds pages only when `ops.captions` -> `timeline.captions.enabled = ops.captions && pages.length > 0` (`build.ts:153`) -> `composition.tsx:206` renders `Captions` only when enabled. Burned-in captions are disabled correctly. Leaks:
- `captionsStage` (`stages.ts:798-808`) writes `captions.srt` whenever words exist, so an SRT is exported and listed as a deliverable even when captions are Off (summary: "SRT sidecar only"). That looks intentional, but `OPERATION_META.captions` says "Burned-in word-by-word subtitles and SRT", so Off promises no SRT.
- The prompt reserves the caption band for `auto` even when the planner later decides no captions (`prompt.ts:119`).
- The footage fit pass and the prompt use source dimensions (see 2.5).

**Studio.** `settings.operations` is never read. `provider-plan.ts:126` and `local-plan.ts:129` hard-code `'captions'` in `plan.operations`; `compile.ts:124` enables them whenever there are pages; `compile.ts:130` always builds the SRT; `studio-review.ts:155` passes `captions: true`. The guide documents this (`CONTENT_CREATION_GUIDE.md:225,438`). Disabling captions does **not** disable them in studio. There is no studio control, and the operation switch says Off while captions render. Per AGENTS.md ("every editing effect belongs to an operation... stripped unless applied"), this is a rule violation that the docs acknowledge.

## 5. `fitGraphicsToSafeArea` limits (`layout.ts:89-136`)

- **Text only** (`isText`, `layout.ts:65-67`: `text`/`math` with text). Rects, ellipses, arrows, connectors, paths, icons, objects, charts (whose internal labels render at the chart's bottom, `graphics.tsx:239`), plots, flows, compare, axes and particles are never checked. `kind: label` nodes compile to `text` with a `label <target>` link (`contracts/src/semantic.ts:344-348`), so they are checked, but their position comes from the link (see below).
- **4 time samples** `[0, .35, .7, 1]` (`layout.ts:63`), not keyframe times. A bounce keyframe at t=0.5 or an `along` path dipping low between samples is missed. `diagnoseGraphic` already uses keyframe times (`motion-diagnostics.ts:22-30`); the fit pass does not reuse that.
- **Moves individual labels.** `shiftElementY` moves one element (base `y` and every `y` key) by the worst overflow. A label annotating an object or a flow node is detached from it. Connectors that use the label's anchors follow, but the object stays in the band under the caption. Siblings in a row become misaligned.
- **Linked elements.** Elements positioned by `label target=`, `follower`, anchors or connectors derive their position from links, so changing `y` may have no effect. They end up `unresolved`, reported only as a warning.
- **Parent coordinate conversion** uses the parent box at `worstT` only. With an animated parent (scale or `h` track) the shift is wrong at other times.
- **Hidden ink.** It checks the element box, not measured text. Wrapped text that overflows the box downward is not seen. RTL/mixed text measurement is absent: no width, line count or bidi run measurement anywhere in the engine.
- **Wrong band** (32%/20% vs actual 2-line plate up to 35.8% for energetic 9:16) and the **wrong dims** in footage validation.
- It never considers **when** a caption page is visible. A label in the band during a silent scene (no caption) is moved needlessly, and caption gaps are not used.
- No upward bound: shifting up can push an element into the title area, off the top, or onto other elements. Nothing checks overlap between graphic elements.
- No alternatives: it never moves the caption, scales the whole graphic, or picks another layout.

## 6. Deterministic text measurement options

1. **`@remotion/layout-utils` `measureText` / `fitText` / `fillTextBox`**: not installed (no `@remotion/layout-utils` in `node_modules/.pnpm`). It would need to be added at exactly `4.0.549` (AGENTS.md: same exact version). It measures in the **browser DOM** (creates a span), so it works in the Player and inside a Remotion render. It does not work in Node video-engine validation or planning, which is where the fit pass runs. It is useful for a render-time assertion or for a `calculateMetadata` pre-pass only.
2. **Font-metric tables (recommended for planning and validation).** The bundled fonts are the only fonts the renderer uses (`fonts.ts:1-7`: Heebo 400/500/700/800, Rubik 500/700/800). Fontsource ships WOFF1 (`heebo-hebrew-800-normal.woff` etc.), which can be read with zlib. `woff.mjs` already extracts advance widths, `unitsPerEm` (Heebo 2048, Rubik 1000), ascender/descender (Heebo 2146/-862, Rubik 935/-250) and cap height. A build-time script (in `scripts/`, Node) can generate `packages/contracts/src/font-metrics.generated.ts`: for each family+weight, a compact map of advance widths for Latin, Latin-ext, Hebrew (U+0590-05FF, niqqud as 0 width), digits and punctuation, plus a fallback average. Contracts stays free of Node APIs because the data is a checked-in constant. Kerning is ignored (about +/-2%). Hebrew has no contextual shaping, so additive advances are accurate. Arabic would need shaping, but it is not a supported language.
3. **Approximate char widths**: what `motion-diagnostics.ts` does now (0.42). Measured averages show it underestimates bold uppercase by about 30%. Use only as a fallback for unknown code points.
4. **Verification**: a vitest that renders a few strings with `renderStill` or a Chrome page and compares to the table would be slow. A cheaper approach is a one-off calibration script with the result recorded in the test as golden widths.

Bidi: widths are direction-independent. Line breaking must use the same rule as the renderer. Captions are inline-block tokens with `unicodeBidi: isolate` and no whitespace between them, so a break is allowed between tokens only, and a token never breaks internally. Graphics text uses `pre-wrap` (breaks at spaces and explicit `\n`; a long word overflows). A measurer must implement both: `breakTokens` (caption) and `breakWords` (graphics, honoring `\n`). Mixed runs only affect visual order, not line count, under these rules.

## 7. Proposed single authoritative safe-area module

**Location:** `packages/contracts/src/safe-area.ts` + `packages/contracts/src/text-metrics.ts` + `font-metrics.generated.ts`. Reason: `motion-library` (render and Player), `video-engine` (planning, validation, compile) and `apps/web` (editor overlays, guides) all need identical numbers, and web may import only contracts and motion-library. Pure TS, no DOM, no Node.

```ts
// text-metrics.ts
export type FontFamily = 'Heebo' | 'Rubik';
export interface TextStyle { family: FontFamily; weight: 400 | 500 | 700 | 800; sizePx: number; lineHeight: number; uppercase?: boolean; letterSpacingEm?: number }
export interface MeasuredText { lines: string[][]; lineWidths: number[]; width: number; height: number; overflowX: boolean }
export function advanceEm(ch: string, family: FontFamily, weight: number): number;
export function measureRun(text: string, style: TextStyle): number;                    // px
export function layoutTokens(tokens: string[], style: TextStyle, maxWidthPx: number, gapPx: number): MeasuredText; // caption rule
export function layoutParagraph(text: string, style: TextStyle, maxWidthPx: number): MeasuredText;               // pre-wrap rule

// safe-area.ts
export interface Rect { x: number; y: number; w: number; h: number }         // px
export interface FrameSpec { width: number; height: number }
export type CaptionAnchor = 'bottom' | 'top' | 'raised';
export interface CaptionStyleGeometry { fontPx: number; lineHeightPx: number; padX: number; padY: number; radius: number; maxContentWidth: number; maxLines: 2; plate: boolean; tokenGap: number }
export function frameClass(f: FrameSpec): 'portrait' | 'square' | 'landscape';   // one threshold for everyone
export function captionStyleGeometry(f: FrameSpec, preset: StylePreset, plate: boolean): CaptionStyleGeometry;
export function captionRect(f: FrameSpec, g: CaptionStyleGeometry, lines: 1 | 2, anchor: CaptionAnchor, widthPx?: number): Rect;
export function captionReserve(f: FrameSpec, preset: StylePreset, plate: boolean): Rect;   // worst case: 2 lines, full width, + margin
export interface SafeAreas { frame: Rect; platform: Rect[]; title: Rect; content: Rect; caption: Rect | null; captionAlt: Rect | null }
export function safeAreas(f: FrameSpec, opts: { captions: { preset: StylePreset; plate: boolean } | null; platformUi: boolean }): SafeAreas;
export function toFractions(a: SafeAreas, f: FrameSpec): SafeAreas;            // for prompts and graphics coordinates
export function describeSafeAreas(a: SafeAreas, f: FrameSpec): string;         // single prompt text for studio-plan, edit-plan, both repair prompts
export interface CaptionPageLayout { lines: 1 | 2; widthPx: number; anchor: CaptionAnchor; rect: Rect }
export function layoutCaptionPage(page: CaptionPage, f: FrameSpec, preset: StylePreset, plate: boolean, anchor?: CaptionAnchor): CaptionPageLayout;
export function paginateCaptions(words: TimedWordLike[], f: FrameSpec, preset: StylePreset, plate: boolean): CaptionPage[]; // splits by measured width, never > 2 lines
```

Changes that follow:
- `captions.tsx` reads `captionStyleGeometry` and the per-page `layout` (anchor, rect) from the timeline instead of computing `0.24/0.1/0.47/0.13`. Set `boxSizing: 'border-box'` explicitly so the Player and the render agree. Remove the `maxHeight` clip because the pager guarantees at most 2 lines.
- `CaptionPageSchema` gains optional `layout: { anchor, lines }` (default bottom, measured lines) so old timelines still parse.
- `compile.ts` and `build.ts` both call `paginateCaptions` (removes the studio-only 42/8 pager and honors the preset).
- `layout.ts` becomes a thin consumer: `compositionSafeAreas` and `formatSafeAreas` are replaced by `safeAreas` and `describeSafeAreas`. `studio-plan.md:24`, `studio-review.ts:246` and `stages.ts:1220` use `{{SAFE_AREA}}` filled from the same function with **output** dims.
- One `frameClass` threshold replaces `captions.tsx:34`, `layout.ts:23` and `build.ts:28`.
- Studio honors `settings.operations.captions` (`off` drops `'captions'` from operations and drops burned-in pages; decide whether the SRT is still written, and document it). Update `CONTENT_CREATION_GUIDE.md:199,225,361,438` and bump the stage versions for studio plan, compose and review plus footage `plan`, `validate_plan`, `timeline`, `captions` and render (`stages.ts`, and the `run(name, versionNo, ...)` calls in `studio-run.ts`).

## 8. Collision detection and deterministic corrections

**Sampling.** A new `packages/video-engine/src/layout/collisions.ts`:
- Times: union of all keyframe times, the midpoints between consecutive keys, every caption page boundary that falls inside the graphic, and a uniform grid of `ceil(durationFrames / 3)` frames (every 3rd frame). All of it is pure math through `resolveElements`, so 100 to 300 samples per graphic are cheap.
- For each sample: the visible elements (`opacity >= 0.15`, `draw > 0`), each with an **ink box**. Text: `layoutParagraph` at the rendered px size, centered in the element box as `graphics.tsx` does (flex center, so overflow is split above and below). Shapes: the element box including stroke and `scale`/`rotation` (rotated AABB). Lines, arrows and connectors: a segment polyline with stroke width, plus the arrowhead. Paths: the path bbox scaled into the element box, multiplied by `draw`. Followers and `along`: the resolved position. Charts and plots: the box plus a label strip.
- Importance: text, math, label, arrowheads and connectors that touch text are `critical`. Objects, icons and chart bodies are `important`. Decorative particles, backgrounds and full-frame solids are `ignore`.
- Caption occupancy: for each frame, the page shown (binary search on pages) -> `layoutCaptionPage(...).rect` expanded by `0.25*fontPx`. No page means no caption obstacle.
- Output: `Collision { graphicId, elementId, cluster, frames: [from, to], maxOverlapPx, importance, kind: 'caption' | 'frame-edge' | 'platform' | 'element' }`, merged into contiguous frame ranges.

**Correction ladder** (deterministic, first success wins; each step is re-checked with the same sampler):
1. **Reposition the caption for that page** (`anchor = 'top'` or `'raised'`) when the top caption rect is free for the page's whole frame range and the collision is only in the lower band. Cheap and keeps the drawing intact. Hysteresis: do not flip anchors for pages shorter than about 0.8 s or more than once every 2 s.
2. **Move a coherent group.** Build clusters as the union of the parent tree, connector `from`/`to`, `label target`, `follower target` and anchors, plus elements whose boxes overlap at t=1. Translate the whole cluster up by the max overlap (root-level `y` plus all `y` keys of the cluster roots), clamped to the content rect. Check that no new element-element collisions appear.
3. **Scale the graphic into the content rect.** Uniform scale of the whole graphic (every root about the content-rect center, or a new optional graphic-level `viewport` transform in the schema, gated like other fields), with a minimum text size (`fontSize >= 0.026`, already enforced in `validate.ts`) as the stop condition.
4. **Reflow text.** Widen the text box within its parent, or reduce lines by changing `w`, before shrinking `fontSize`. Never below the readable minimum.
5. **Alternative layout.** Captions top for the whole scene, or a caption-free window (only when narration allows, e.g. a scene with no speech), or for footage, move the overlay rather than the caption.
6. **Report unresolved** as `LAYOUT_CAPTION` with the cluster, frame range and overlap px, so the AI repair receives exact coordinates instead of a screenshot guess. Do not treat caption findings as resolved unless the sampler says so (fix `studio-review.ts:162`).

Run the pass in: studio after `ingestStudioProviderPlan`/local plan and again after any repair (in compose, before `compileStudioTimeline`), footage `validate_plan` with output dims, and footage review repair. Add tests: plate bounds per preset and aspect (golden numbers from section 3), prompt text derived from `describeSafeAreas`, 2-line cap of the pager for long words in energetic 9:16, studio caption Off, a moving label crossing the band between samples (t=0.5 keyframe), and a cluster move that keeps a connector attached.

## 9. Tests that exist today

- `packages/video-engine/test/quality.test.ts:146-189`: two `fitGraphicsToSafeArea` cases (portrait lift, no-op). No case for non-text, links, landscape, or output vs source dims.
- `packages/video-engine/test/timeline.test.ts:90-101,125+`: footage caption enablement and paging; `studio.test.ts:38,80-95` asserts studio always contains captions.
- No test covers `captions.tsx` geometry, the studio prompt's band, the 3-line clip, or Player vs render box sizing.
