# Baseline evidence: other prior productions (Phase 7 investigation, read-only)

Evidence dir: `/private/tmp/claude-501/-Users-arivainer-Projects-video-factory/6906a5f2-9942-4153-a8ae-7536f2898701/scratchpad/baseline/other/`
No repo or workspace file was modified. No AI provider was called. The MEMORY_001 stills were rendered locally
with the existing, hash-matching bundle `workspace/cache/remotion-bundle-b79e0aa817fefe7a` (read only) via the
built `packages/video-engine/dist` (`compileStudioTimeline` + `renderTimelineStill`), outputs in scratchpad.

## 1. Hebrew physiology — `c344b3db-...` ("physiology test")

Files: `workspace/projects/c344b3db-7e73-478f-ab1e-118f5a8ad33a/stages/studio_render/6bcca8ba810b7e14/{final.mp4,studio-plan.json,captions.srt,studio-timings.json}`
- 1080x1920, 180.0 s, narration = Mac voice "Carmit" (Chatterbox skipped for Hebrew), provider plan (1 plan call + 3 review calls).
- Brief conflict: `targetDurationSec: 180` while the instructions say "approximately 90–120 seconds". The planner followed 180 → **6 scenes x ~30 s, ~61 words each, one diagram per scene** (`studio-timings.json`). The studio_review summary itself says "the roughly three-minute edit exceeds the 90–120 second target. Captions obscure diagram labels in scenes a and c".

Contact sheet: `physio-sheet.png` (one frame per 7.5 s, 8x3), detail: `physio-detail.png` (t=22/58/128/168 s).
Observed:
1. **Slideshow structure.** Each 30 s scene is one diagram that builds up and then holds. Top-left headline + diagram + caption box = presentation slide. A progress bar runs along the top (`showProgressBar: operations.has('animations')`, `packages/video-engine/src/studio/compile.ts:125`).
2. **Portrait frame filled like a 16:9 slide.** Content sits in a band y≈0.1–0.66; the caption plate at y≈0.67–0.76; the bottom ~25% of the 9:16 frame is empty in every frame. The planner prompt never states the aspect ratio (`grep aspect|portrait|9:16` in the generated prompt = 0 hits).
3. **Caption/label collision.** Labels sit flush on the caption plate ("הומאוסטזיס • יציבות פנימית יחסית", "מגע נעים עשוי לעודד רגיעה", "קשר לימפה", "אות עצבי"). The post-review fix "Moved labels out of the caption band without another model call" lifted text only, clamping every scene's root content to bottom ≈0.668 (scene d 0.767) — labels detach from shapes and stack on the plate edge.
4. **Weak drawing quality.** Scene c (interstitial fluid) is illegible: disconnected lines, a stray dot, orphan arrowheads, overlapping blobs. Muscle/heart scenes are clip-art level (lens-shaped "muscle", two rounded rects for heart chambers, lung outline). Thin 2–3 px strokes and tiny labels (≈0.028 of short side) on a 1080-wide portrait frame.
5. Captions: boxed dark plate, 2 lines, keyword highlight in amber; legible, but mid-frame and fighting diagram labels. One caption page shows the plate faded grey (transition), fine.

## 2. MEMORY_001 — `daf72b0c-...` (failed)

Yes, it is the fictional robot story. Brief: `workspace/projects/daf72b0c-9108-40ce-af21-877058086147/studio/brief.json` — 7 scripted scenes (glitch photo, memory windows, SYNTHETIC files, KEEP THE LIE / DELETE EVERYTHING, robot facility, sunrise escape, MEMORY_002 loop), `narration: "none"`, 60 s, 16:9, style cinematic, intelligence quality, very explicit art direction (consistent robot character, amber→cyan→red arc, camera push-ins, ≤24 nodes).

**Why it failed** (DB `workspace/db/video-factory.sqlite`, `processing_stages`):
`studio_plan|failed|{"code":"STUDIO_PLAN_INVALID","message":"The planner returned no speakable scenes.","hint":"Try the video again. A failed attempt still counts toward the budget.","retryable":true}` attempts=2.
`ai_invocations`: 2 Codex calls, both `status=success`, 319 s / 334 s, ~18.4k in / 15.4k–16.4k out tokens each — i.e. ~11 minutes and two quota-charged calls wasted.

Root cause: `packages/video-engine/src/studio/provider-plan.ts:85-87`
```ts
const spoken = scene.spokenText.replace(/\s+/g, ' ').trim();
const title = scene.title.replace(/\s+/g, ' ').trim().slice(0, 120);
if (!spoken || !title) continue;
```
then `:121` throws when no scene remains. For `narration: 'none'` the prompt says "Text on screen only. durationSec is how long the picture stays up." (`provider-plan.ts:52-53`) and the brief says "No narration. No dialogue." — so Codex correctly returned `spokenText: ""` for all 7 scenes, and ingest dropped every scene, including fully valid graphics. The schema/contract has no concept of a scene with picture but no words. The failure is deterministic: retrying can never succeed for a no-narration brief. The pipeline log also prints "Codex produced a valid studio-plan" after the error (job log ordering).

Raw model outputs were retained (not in the stage dir, which is empty) at
`workspace/tmp/codex/studio-plan-1797064954126-e47afc62/output.json` and `.../studio-plan-1797065375481-1845d2bd/output.json` (+ `prompt.md`, `schema.json`). Copied to scratchpad.

**What the planner drew** (plan A; both attempts are near-identical in structure):
| scene | nodes | content |
|---|---|---|
| glitch | 15 | room group with scale push-in 1→1.07, alcove, floor perspective path, robot group (limbs path, body rect, head rect, eye socket, eye with blink scale), amber photo group (clip) with robot+child silhouettes, child path blinks out at t≈0.064–0.088 with a "tear" glitch path, dust particles |
| fragments | 19 | robot + three memory windows (sunset with sun, candle with flickering flame, child's hand path), fragments path + particles for the collapse |
| discovery | 17 | system interface panel, grid path drawn on, 3 rects with 3 `SYNTHETIC` texts, robot with blue eye cross-fading to red eye |
| decision | 17 | robot, photo, KEEP THE LIE / DELETE EVERYTHING buttons, press highlight, arm path reaching |
| facility | 16 | hall perspective walls, 3 path rows of inactive robots, room rect + shard path disintegrating, debris particles, glowing cable path drawn on, robot |
| escape | 23 | world group; door group (clip) containing sky gradient, halo, sun rising, land path, horizon, two door panels sliding open; frame; cable lead/loose paths; robot with 3 arm paths for reaching, red→blue eye |
| loop | 24 (cap) | system rect, tracks, memory group (clip) scaled 1→0.56 for the pull-back containing frozen sunrise + simplified one-path robot, window frame, `MEMORY_002`, `INSTALLATION COMPLETE`, reset group recreating the apartment with a one-path robot, black rect fade |

**Could the contract express it?** Mostly yes. With `spokenText` patched to the title, both plans ingest cleanly (7 scenes, 7 graphics, every graphic passes `compileIncomingGraphic` + `GraphicSchema`). Rendered stills (`memory001-planA-sheet.png`, 3 stills per scene at 12/50/90 %; rows are alphabetical: decision, discovery, escape, facility, fragments, glitch, loop) show a genuinely recognizable, appealing robot character, a working photo, memory windows, SYNTHETIC files, choice buttons, robot rows and cable. This is the best-looking output in the whole workspace. Gaps found:
1. **Renderer bug: `fill: null` rect/ellipse is painted solid accent.** `packages/motion-library/src/graphics.tsx:134` `const fill = paint(el.fill, … preset.palette.accent)` and `:187` `background: el.type === 'ring' ? 'transparent' : fill`. The prompt tells the model "Unused strings are null" (`prompts/studio-plan.md:51`), so stroke-only frames (escape `frame`, loop `window`) render as opaque amber (#e7c27a) blocks that hide the sunrise, door panels and sun. Escape and loop — the climax and the twist — are destroyed (`stills-A/escape-90.png`, `stills-A/loop-50.png`).
2. **No reusable character/symbol.** The robot (6 nodes) is copy-pasted in every scene (~25–35 % of the 24-node budget). In `loop`, the budget forces the robot to collapse into single paths (`reachbot`, `resetbot`) which render as a black silhouette — the character changes look at the most important moment.
3. **No instancing/repeat.** "Hundreds of identical files" = 3 rects; "rows of identical robots" = 3 hand-drawn paths.
4. **No shots/cuts inside a scene, no camera.** The loop scene sequences 4 beats (frozen sunrise, pull-back to interface, MEMORY_002, reset to apartment, cut to black) by opacity keyframes inside one 8 s graphic; camera moves are faked by scaling a root group.
5. **Silent film is not a mode.** Even if ingest accepted empty speech, studio always enables `captions` (`provider-plan.ts:124`), and silent mode turns `spokenText` into on-screen caption words (`compile.ts:56-60`; studio-run summary "No narration. The words stay on screen."). There is no "no text at all" path.
6. Caption paging ignores scene boundaries: `captionPages` (`compile.ts:180-205`) only breaks at 42 chars / 8 words / sentence end, so un-punctuated text yields pages that show the next scene's words early (visible in the patched render: "Decision The Truth The Escape The Loop").
7. Progress bar is drawn on a cinematic short film (`compile.ts:125`).

**Fixture candidate (saved):**
- `/private/tmp/claude-501/-Users-arivainer-Projects-video-factory/6906a5f2-9942-4153-a8ae-7536f2898701/scratchpad/baseline/other/memory001/studio-plan-1797064954126-e47afc62.output.json` (raw provider plan A, wire format, the recommended fixture)
- `.../memory001/studio-plan-1797065375481-1845d2bd.output.json` (plan B)
- `.../memory001/memory001-graphics-fixture.json` (7 graphics with scene title/purpose/duration)
- `.../memory001/*.ingested-plan.json` (ingested with spokenText := title), `.../memory001/stills-A/*.png` + `timeline.json`, `.../memory001/prompt.md`
- Repro scripts: `.../scripts/ingest-memory.mjs`, `.../scripts/render-memory.cjs`

## 3. Relativity — `6d78a1dd-...` ("תורת היחסות v2"), review packages, demo

- **Footage-based.** `source/original.mov` 137.5 s talking-head recording (a person in a hoodie speaking Hebrew to camera). Pipeline is the footage editor (probe/transcribe/plan/captions/motion_assets/final_render), not the studio. Final: `stages/final_render/d13811eb13cf9a46/final.mp4` 1080x1920, 137.5 s. Sheets: `relativity-v2-final-sheet.png` (every 6 s), `relativity-v2-detail.png`, `relativity-source-sheet.png`.
- Observed: full-screen graphic cutaways alternate with the speaker. Cutaways are near-empty black frames with thin gold/cyan line art (light clock = two bars + a line; spacetime = axes + triangle), small labels, large dead space; PiP cards at the top over the speaker. Captions: white/amber bold text with no plate over the speaker's chest/hands — readable on footage; on black cutaways the caption sits mid-frame under a small graphic. One frame shows a stray thin cyan line over the speaker (graphic remnant). Caption fades leave half-transparent text (t≈76 s).
- `workspace/review-packages/relativity-v2-v3/REPORT.md:11` already records unresolved: "covered train-speed label, overlapping speed labels, a light path that misses a mirror, and two Hebrew caption disagreements".
- `workspace/demos/relativity.mp4` (1280x720, 28 s, `relativity-demo-sheet.png`): programmatic demo — dark navy, flat blue rounded-rect "trains", yellow pill "ball", tiny 12 px captions/labels top-left and bottom-left, a lot of empty space, end card "Time dilation / Δt = γ Δt0". Pure slide aesthetic.

## 4. `workspace/review-packages/phase-6-illustrated/catalog.mp4` (fixture render)

1280x720, 45 s, 5 scenes from `packages/video-engine/src/studio/fixtures/library-catalog.ts`, rendered by `scripts/render-studio-fixture.cjs`. Sheet `catalog-sheet.png`, frame `catalog-t22.png`.
- Light flat-infographic look: headline top-left, 3 coloured rounded boxes with arrows, a bar chart, two blue blocks. Lower half of every frame empty.
- **Captions illegible:** white text with no plate on a near-white (#f8fafc) background, tiny, and a page breaks mid-sentence ("the subject. Numbers name the shelf. The"). (Render dated Dec 11 19:52; current `Captions` gets `plate={!props.videoSrc}` at `composition.tsx:207`, so it may predate the plate — worth re-rendering to confirm.)
- Layout defects: "Book" label low-contrast and clipped at the bottom edge of the C38 box; the second connector stops short with no arrowhead; boxes simply fade in.

## Recurring weaknesses (cross-project)

1. **Presentation grammar**: headline top-left + one diagram + caption bar + progress bar; one static composition per long scene (30 s in physiology). No shot changes, camera, depth, parallax, or continuity inside a scene.
2. **Thin, small, sparse drawing**: hairline-ish strokes, 0.028-size labels, clip-art primitives; large dead areas (portrait bottom 25 %, landscape bottom half).
3. **Caption band is defined three different ways**: prompt says bottom 18 % (`prompts/studio-plan.md:24`, `apps/api/src/pipeline/studio-review.ts:246`); safe-area model says 0.32 tall / 0.20 wide (`packages/video-engine/src/planning/layout.ts:25`); renderer places captions at `paddingBottom` 24 % tall / 10 % wide (`packages/motion-library/src/captions.tsx:42`). The planner is never told the aspect ratio. Result: labels land on the caption plate in portrait.
4. **Post-hoc label lifting** (`layout.ts:89-137`) moves only text elements, independently of the shape they label, and only when the reviewer flagged a repairable finding.
5. **Captions**: no plate on light backgrounds (catalog), pages cross scene boundaries / break mid-sentence, always on (even for a silent film).
6. **Contract limits for narrative work**: no symbols/components (reusable characters), no repeat/instancing, no sub-scene shots or camera, 24-node cap, `fill:null` renders opaque accent, scenes require spoken words.

## Evidence file list
- `.../baseline/other/physio-sheet.png`, `physio-detail.png`, `physio-t{22,58,128,168}.png`
- `.../baseline/other/relativity-v2-final-sheet.png`, `relativity-v2-detail.png`, `relativity-source-sheet.png`, `relativity-demo-sheet.png`
- `.../baseline/other/catalog-sheet.png`, `catalog-t22.png`
- `.../baseline/other/memory001-planA-sheet.png`, `memory001/…` (see fixture list)
