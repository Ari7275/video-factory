# Audit: Studio quality review, repair, and AI usage (Phase 7 prep)

Read-only investigation. No repo or workspace files were modified, and no AI provider was called.
Evidence comes from code, `workspace/db/video-factory.sqlite` (`ai_invocations`, opened read-only),
`workspace/tmp/codex/<call>/{prompt.md,schema.json,output.json}`, saved stage dirs, job logs and file atimes.
Helper script: `scratchpad/fit.mjs` (runs `fitGraphicsToSafeArea`/`planReviewSamples` from built `dist` on saved files).

---

## (b) Root cause of the 250k–306k-token repair calls (most important)

### Facts from the database

`ai_invocations`, one row per Codex `exec`. The repair call is always the second `studio_review` row:

| project | call | input | cached | output | duration |
|---|---|---|---|---|---|
| 90e648d5 (gravity) | review | 23,140 | 0 | 1,488 | 34s |
| 90e648d5 | **repair** | **306,309** | **225,536** | 6,329 | 146s |
| 90e648d5 | verify | 19,444 | 0 | 562 | 16s |
| 8bbbf4a1 (physiology, project deleted) | **repair** | **249,938** | **210,560** | 2,370 | 74s |
| c344b3db | repair | 155,428 | 125,056 | 2,132 | 56s |
| 183d2d3f | (no repair call: deterministic fit only) | | | | |
| footage 6d78a1dd | repair | 463,434 | 406,016 | 9,636 | 210s |

Every other call (plan, review, verify) is a single ~18–40k request with `cached = 0`.

### It is not a resumed session

`buildCodexExecArgs` (`packages/ai-provider/src/codex-cli.ts:61-79`) always passes `--ephemeral`, uses a
fresh scratch `--cd` dir per attempt (`:215`), sends the prompt on stdin, and never uses `resume`. Each row has a
distinct `providerSessionId`. Images are not the cause either, because the repair call sends none (`studio-review.ts:253-263`).

### It is a multi-request agent loop inside one `codex exec`, caused by truncated scene JSON

The usage on `turn.completed` adds up every model request in the turn. A large cached share (74–88%) means
~10–14 sequential requests re-sent a growing shared prefix. The model was running (read-only) shell commands.

What triggers it:
1. `studio-review.ts:249` → `JSON.stringify(context.graphics).slice(0, 9000)`. It cuts the scene JSON mid-string.
   This also happens in the footage flow, `stages.ts:1222`.
2. Out of 9 saved repair prompts in `workspace/tmp/codex/repair-patch-*`, 6 had **truncated, invalid JSON** in the SCENES block.
   Gravity (`repair-patch-1797063847556-dfbb7753/prompt.md`): the findings target `s1, s3, s4, s6`, but only `s1` and a
   partial `s3` fit in 9,000 chars. Elements serialize with every null field, about 600 chars each.
   Physiology (`repair-patch-1797012319680-449b9a4b`): the findings target `c, c, d, f`, and only `a` and a partial `c` were sent.
3. The model was asked to edit scenes it could not see, so it went looking:
   - The gravity patch output has `updateElements s6` with element ids `cold`, `hot`, `wait`. These strings **do not occur anywhere in the
     prompt**, but they match the real `s6` element ids in `stages/studio_plan/*/studio-plan.json`. The model read the plan from disk.
   - File atimes during the gravity repair window (10:24:07–10:26:33 local): `workspace/projects/183d2d3f.../stages/studio_compose/bab9bc2ad3c22a96/studio-timings.json`
     and `workspace/projects/c344b3db.../stages/studio_review/10c638f46da2a551/studio-plan.json` were both read at 10:24:45.
     These belong to **other projects**. The Codex agent browsed the workspace with `--sandbox read-only`, which still allows
     reading the whole filesystem. The project's own plan probably shows no atime change because of relatime semantics, since it had already been read after its last write.
4. The JSON-schema `schema.json` is 26 KB (≈7k tokens). Together with the Codex system prompt, it puts every request at about 20k tokens. 13–15 requests come to about 300k.
5. The repair and verify calls pass **no `onLog`** (`studio-review.ts:253-263`, `304-315`). Because of that, `handleEvent`'s
   "Codex attempted a command" warning (`codex-cli.ts:331`) never reaches the job log. In the review call, which does pass `onLog`, no commands appear.

### Consequences
- About 10× token cost per repair, and the time grows to 2.5 minutes.
- Privacy and isolation: the model reads other projects' plans and timings. The AGENTS.md rule says to treat data as delimited untrusted blocks, and here the model pulled extra untrusted data from disk.
- Quality: the model edits scenes from guesses or from a different project. Gravity's verification then reported **introduced** errors ("featureless black disc" in s5/s6).

### Fix
- Never truncate JSON with `.slice`. Build a compact per-scene digest instead: only the targeted graphics, only the
  elements referenced by findings plus their parents and link targets, with null and default fields removed. Enforce a budget by dropping whole
  scenes or elements, and send only one scene per finding target if needed. If it still doesn't fit, split the request or skip it. Never send broken JSON.
- Add an "answer from the prompt only. Do not run commands or read files" instruction to all prompts. Even better, give Codex an empty
  sandbox. Options: `--cd` into an empty dir *outside* the workspace (not `workspace/tmp/codex/...`), and, if supported, a config that disables
  the shell tool (`-c tools...`/`features`). Treat any `command_execution` event as a failure/abort signal in `handleEvent`.
- Pass `onLog` to every `generateStructured` call.
- Add a per-call input-token guard: abort when the cumulative `turn` usage exceeds, for example, 60k (needs streaming usage; otherwise abort
  on the first `command_execution` event).
- Shrink the repair wire schema. `RepairPatchWireSchema` forces full `GraphicElement`s with every field, which produces 26 KB of schema and large outputs.
  Prefer `adjustLayout` nudges and a sparse `setProps {elementId, props}` op.

---

## (a) How review frames are chosen, and why defects are missed

`planReviewSamples(timeline, { maxFrames: 8 })` at `studio-review.ts:93`, implemented in `packages/video-engine/src/planning/review-samples.ts:66-148`:
1. One `final` frame (at 92% of the window) per enabled graphic (`:93-100`).
2. Then `mid` and `intro` for graphics ranked by element/track count (`:101-111`).
3. Then animation-key `event` frames, overlays, one gap "footage" frame, and the first caption page (`:112-142`).
4. `push` drops anything within ±2 frames of an earlier sample, and everything after `maxFrames` (`:85`).

Gravity (7 graphics, 57.6s, vertical, 38 caption pages), computed with `scratchpad/fit.mjs`:
`[6.9 s1 final, 14.5 s2 final, 22.2 s3 final, 29.9 s4 final, 37.0 s5 final, 44.3 s6 final, 56.6 s7 final, 51.3 s7 mid]`.

Why this misses defects:
- **Seven of the eight frames are fixed at 92%** of each scene. Intros, builds, transitions, mid-scene states and 37 of 38 caption pages are never seen.
  The caption sample (`:140-142`) is pushed last, so it is always dropped when there are 8 or more graphics.
- **No collision-driven sampling.** Frames are not chosen where a caption page overlaps text elements, where an element leaves the frame, or where
  opacity drops. The sampler has no geometry at all.
- **Resolution.** Frames render at `scale: 0.5` (`:99`). For 1080×1920 that is 540×960. Eight are tiled 4×2 into a 2184×1928 JPEG at `-q:v 4`
  (`tileImages`, `packages/media-processing/src/ffmpeg.ts:480-503`) and sent as **one image**. Vision models downscale large images, so each cell ends up
  a few hundred px wide and small labels and caption text become unreadable.
- **Coverage is "complete" when every graphic has one `final` frame** (`reviewCoverage`, `:158`), so the UI reports full coverage for 1 frame per scene.
- The reviewer gets wrong times. The prompt PLAN lists `graphic.start/end` from the plan (`studio-review.ts:126`, s1 0–8, s2 8–16 …), but the
  timeline places graphics on the narrated scene windows (`compile.ts:134-145` `placeGraphic`; the real windows are s1 0–7.5, s2 7.5–15.1 …).
  The model therefore produced "planned cuts lag the narration" findings, partly from comparing stale plan times with actual audio. The repair
  INDEX has the same stale times (`repair.ts:156-158`).
- `{{ISSUES}}` is hard-coded to `'(none)'` (`studio-review.ts:127`), so no deterministic diagnostics reach the reviewer.

Recommendations: drop the contact sheet in favor of 2–3 images of 2–4 frames each, at full 1:1 cell size of at least 720 px on the short side. Sample by risk:
the frame of maximum caption/text overlap per scene, the first frame of each scene after its intro animation, 50%, and the final frame. Add one
frame per caption page group. Give the reviewer real timeline windows (from `timeline.graphics`), not plan start/end.

---

## (c) Bug: a successful local layout fit suppresses unrelated overlap findings

`apps/api/src/pipeline/studio-review.ts:154-162`:
```ts
const fitted = fitGraphicsToSafeArea(plan.graphics, { width, height, captions: true });
if (fitted.moved.length) { plan = ...; repaired = true; outcome = 'Moved labels out of the caption band ...'; }
const pending = repairable.filter((finding) => !(fitted.moved.length && /overlap|caption|obscur|collision|band/i.test(`${finding.description} ${finding.suggestedCorrection}`)));
```
- If **any** text element in **any** graphic was moved, every finding whose text mentions overlap, caption, obscur, collision or band is dropped from
  the repair. This ignores whether the finding's `targetId`/`elementId` is in `fitted.moved` (values look like `"s4:ptxt"`), and whether the problem was
  a caption collision at all. Examples: "label overlaps arrow" or "caption text wrong" in a scene that was never moved.
- It also never re-checks that the fit fixed the specific finding. Gravity: moved = `s3:eqtext, s4:ptxt, s5:sattxt, s7:pressuret`.
  The s4 and s7 findings ("caption obscures a label", "final cross-section loses one of the three labels") were filtered out. Only 4 of 6 went to repair.
- The fit only considers text/math elements (`layout.ts:65-67`) against a static band. Shapes, arrows and icons in the band, and multi-line caption heights, are ignored.
- The same pattern exists in the footage flow, `stages.ts:991-993` (`layoutFinding`) and `:1204-1210`. There `fitted.moved.includes(e.id)` (`:1208`)
  never matches, because `moved` holds `graphic:element` strings, so `changedIds` misses the moved graphics.
- Safe-area mismatch: the repair prompt says "bottom 18%" (`studio-review.ts:246`), but `compositionSafeAreas` uses 32% for vertical and 20% for
  landscape (`layout.ts:25`). Gravity is vertical (1080×1920), so the repair model got the wrong band.

Fix: suppress a finding only when its `targetId` and (`elementId` or overlapping box) appear in `fitted.moved`, **and** a re-run geometry check
shows no remaining text/caption overlap for that scene at the finding timestamp. Better: run the fit before the first render (see e). Then use one shared
safe-area constant for prompts.

---

## (d) How findings are verified, and false "resolved"

`verifyRepair` (`studio-review.ts:280-318`):
- It recompiles the plan, then `planReviewSamples(compiled.timeline, { maxFrames: 6 }).filter(phase === 'final')` (`:282`). That is **only the first 6 graphics'
  final frames**, not the changed scenes or the finding timestamps. Gravity has 7 graphics, so s7 was never re-rendered. The verifier said "No s7 frame appears in the contact sheet"
  (`tmp/codex/repair-verify-1797063998516-90191043/output.json`).
- It sends **all** `review.findings` (`:179`), including ones the deterministic fit handled and ones never sent to repair. Scenes are given as id/label only.
- It returns one boolean: `verdict.resolved && no introduced` (`:316-317`). There is no per-finding status. `blockingFindings = verified ? 0 : repairable.length` (`:194`) is all-or-nothing.
- **A finding can be marked resolved for the wrong reason.** Verification looks at a different frame and moment (92% of the possibly re-windowed scene) than the
  one the finding referenced (`timestampSec`). The caption page on screen differs, so an overlap can "disappear" because shorter caption text is showing, or
  because a different object, an adjacent label or a moved neighbor now sits there. Nothing ties the finding to element geometry. Gravity: "The sampled caption leaves
  both labels readable" for s4 was judged from one still.
- **`adjustTiming` is a silent no-op in studio.** `placeGraphic` (`compile.ts:135-137`) uses the scene window whenever `graphic.id === scene.id`, which is always
  true for provider plans, and ignores `graphic.start/end`. The gravity patch spent 4 `adjustTiming` ops, and the summary claims "Set ... cuts to 23.8s, 32.3s and 39.6s",
  but nothing changed. Timing findings are not repairable through the plan. Mark them `repairable: false`, or map them to scene/beat changes.
- **No rollback on failed or regressing verification.** Gravity verification reported `introduced: true` errors (black discs in s5/s6), yet `recompiled = true`
  (`:217-228`), and `studio_render` renders the repaired timeline (`studio-run.ts:420-421`) and copies the repaired plan into the version (`:458-459`).
  The shipped video contains the regression.
- Studio repairs skip `validateAndRepairPlan`/`diagnoseGraphic`. Only `StudioPlanSchema.parse` and an "at least 2 illustrated" check run (`:271-273`). The footage flow does re-validate (`stages.ts:1239-1246`).

Fix: verify per finding, keyed by `{findingId, graphicId, elementId, timestampSec}`. Re-render the **same timestamps** (mapped to new scene windows) plus
one changed-scene frame. Run the deterministic geometry checks before any AI verify. Keep the pre-repair plan, and if verification says unresolved or introduced,
ship the original (or the deterministic-fit-only) plan.

---

## (e) Deterministic checks: what exists and what's missing in the studio flow

Exists in code:
- `diagnoseGraphic` (`motion-diagnostics.ts:37-135`): LINK_INVALID, ZERO_SIZE, PATH_DEVIATION, CONNECTOR_GAP, TEXT_OVERFLOW (heuristic, 0.42 em/char), TEXT_SMALL,
  POSITION_JUMP, BLANK_GRAPHIC, SMALL_SCENE.
- `fitGraphicsToSafeArea` (`layout.ts:89-136`): text vs static caption band.
- `classifyDarkSections` (`black.ts`): unexpected black intervals.

**None of these run in the studio pipeline before the AI review.** `ingestStudioProviderPlan` (`studio/provider-plan.ts:77-139`) only schema-parses.
`diagnoseGraphic` is called only from `validate.ts:113` (footage). `fitGraphicsToSafeArea` is called in studio only *after* the AI review returns repairable findings
(`studio-review.ts:154-155`). On gravity, `diagnoseGraphic` returned no issues for any scene, but the verifier still saw black discs. So the checks also miss real defects.

Missing entirely:
- **Caption collision against actual caption pages**: caption page text box (measured lines × font size at its time) vs graphic element boxes at the same frame.
- **Text clipping and fit**: measured text width (font metrics) vs box and frame. The current check is a char-count heuristic.
- **Out-of-frame / off-canvas** elements (box outside 0..1 with margin) at sampled t.
- **Element overlap** between labels and other text, or labels over shapes.
- **Contrast**: text color vs background/fill luminance (WCAG ratio). `luminance()` already exists in `black.ts:15`.
- **Disappearing/unreadable elements**: opacity falls to 0 before scene end, an element never becomes visible, or flat dark `object` fills on a dark background (the "black disc").
- **Pixel checks on rendered stills**: blank/near-uniform frames, black frames (`classifyDarkSections` is not used in studio), frame-diff for frozen scenes.
- **Connector endpoints after repair** (CONNECTOR_GAP exists but is never run on repaired studio plans).

Recommendation: add `studioPreflight(plan, timeline)` that runs fit, diagnose, caption collision, contrast and out-of-frame checks at compose time (zero AI).
Auto-fix what can be fixed, feed the rest into `{{ISSUES}}`, and drive frame sampling from it.

---

## (f) Call ceilings

- Profile cap: `intelligenceBudget().maxCalls` (economy 1, balanced/quality 4) in `packages/contracts/src/studio.ts:171-202`, combined by
  `studioCallCap(profile, appMax) = max(1, min(profile.maxCalls, appMax))` (`:205-207`). App max: `maxAiInvocationsPerJob` 1–8, default 4 (`contracts/src/settings.ts:130`).
- Enforcement is per attempt, in `beforeAttempt`, through `claimAiCall` (`apps/api/src/pipeline/ai-session.ts:33-42`):
  plan at `studio-run.ts:228-231` (maxAttempts 2, so a failed plan attempt uses 2 of 4); review/repair/verify at `studio-review.ts:345-348`. Pre-checks are at `:109`, `:163`, `:178`.
- The counter is `aiCalls: { n: 0 }`, created per **run** (`jobs.service.ts:435`). `retry` (`:231-246`) re-runs with a fresh counter, so a retried job can spend another 4.
  `savePlan` creates a new job with a fresh 4.
- **No token ceiling.** One "call" can be an unbounded agent loop (300k–460k tokens). `guardQuota` (`usage.service.ts:64-77`) only checks the remaining account %.
- Minor: the budget check at `:109` runs after rendering 8 stills and tiling, which wastes render time when the budget is already spent.

Fix: count tokens per job (max input tokens per call and per job). Persist the job's used calls on the job row so retries don't reset it. Abort the codex process on `command_execution`.

---

## (g) Versions, caching, and zero-AI re-render

- Versions: `StudioService.createVersion` (`apps/api/src/studio/studio.service.ts:173-198`) is used by `generate` (`:109-117`, POST `projects/:id/studio/generate`)
  and `savePlan` (`:130-141`, PUT `versions/:id/studio-plan` with body `{plan}`). `savePlan` writes `versions/<child>/studio-plan.override.json` and enqueues a studio job.
- Studio stage versions are **in `studio-run.ts`, not `stages.ts`**: ingest 1 (`:168`), plan 2 (`:190`), narrate 3, compose 2, review 1 (`:357-359`), render 2.
  Stage dirs are per project (`ws.stageDir(project.id, name, hash)`), so caches are shared across versions.
- `studio_plan` inputs include the override hash (`:194`). With an override, no AI is called (`:202-206`).
- **But `studio_review` still calls AI on an override run.** Its gate is `brief.planning === 'provider'` + `app.qualityReview` + profile (`studio-review.ts:86-91`, `studio-run.ts:365`).
  The compose/plan hash changed, so the cache misses, and up to 3 more calls run (review + repair + verify). The repair may also rewrite the user's edits.
  The doc comment "No model is called" (`studio.service.ts:129`) is false for review.
- `studio_review` cache inputs (`studio-run.ts:359`) lack: `sharePreviewFrames`, `maxRepairPasses`, prompt hashes (`quality-review.md`, `repair-patch.md`,
  `repair-verify.md`), codex model/effort, the motion-library bundle hash (stills are rendered with it), and the compile code version. Changing the motion library re-renders
  `studio_render` (bundle hash in inputs, `:404`) but keeps the stale review **and the stale `reviewed/timeline.json`** produced by the old `compileStudioTimeline`.
  `studio_compose` likewise lacks a compile/engine version, so changes to `compile.ts` require bumping compose version 2 and review version 1.

Zero-AI re-render paths today:
1. **Same project, nothing changed but motion-library/render code**: POST `projects/:id/studio/generate`. This creates a new version. Plan, narrate, compose and review are cache hits (no AI),
   and render re-runs because the bundle hash changed. The caveat: it reuses the old reviewed timeline and repair, including regressions.
2. **Edited or repaired plan**: PUT `versions/:id/studio-plan`. To keep it at zero AI, review must be off: set Settings `qualityReview=false`, or set brief
   `intelligence: 'economy'`. Changing the brief re-hashes `studio_ingest`, which is not AI but may re-run whisper for audio mode. Neither option is clean.

Recommendation: add an explicit `POST versions/:id/studio/rerender` (or a flag on `savePlan`) with `review: 'none' | 'deterministic' | 'ai'`. It creates a new
VideoVersion, writes the override, and passes `reviewMode` into the `studio_review` inputs so the AI path is skipped deterministically. Also add the missing review/compose cache inputs and bump
`studio_review` to 2 and `studio_compose` to 3 with the fixes.

---

## Other findings
- Untrusted text in studio-review prompts is not passed through `sanitizeUntrusted`: instructions (`:125`), findings (`:247`, `:298`), transcript (`:128`, `:301`).
  AGENTS.md requires it.
- `reviewStudioPicture` has no tests. `apps/api/test` only has `hygiene.test.ts` and `workspace.test.ts`.
  There are no tests for the suppression regex, the truncation, no-op `adjustTiming`, rollback, or the verify sampling.
- The quality summary shown to the user is the **pre-repair** review summary (`:205`), even after a repair.

## Recommended change list (priority order)
1. Replace `.slice(0, 9000)` JSON truncation with a structured scene digest that fits a budget. Forbid tool use and abort on `command_execution`. Run Codex from a dir outside the workspace. Log repair and verify events.
2. Roll back to the pre-repair plan when verification fails or introduces issues. Re-validate repaired studio plans with `diagnoseGraphic` and the fit.
3. Run the deterministic preflight (fit, diagnose, caption-page collision, contrast, out-of-frame, black/blank) at compose time, before any AI call. Feed the results into `{{ISSUES}}`.
4. Scope deterministic-fit suppression to moved element ids plus a geometry re-check. Use one safe-area source for prompts (32% vertical).
5. Use risk-driven frame sampling with larger frames and multiple images. Send the reviewer real timeline windows.
6. Track verification per finding at the same timestamps. Make `adjustTiming` either effective in studio or non-repairable.
7. Add per-job token ceilings and persist the call count across retries.
8. Add an explicit zero-AI re-render endpoint. Fix the `studio_review`/`studio_compose` cache inputs and versions.
9. Add `sanitizeUntrusted` to the studio review prompts, and add tests for all of the above.
