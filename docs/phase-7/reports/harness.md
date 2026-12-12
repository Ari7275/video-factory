# Phase 7 benchmark harness

Nothing was committed and no AI provider was called. `ai_invocations` stayed at **43 rows** in every run.

## Files (all new)
- `scripts/phase7-benchmark.mjs`: modes `rerender-project`, `fixture`, `compare` and `list`.
- `packages/video-engine/src/benchmark/{index,fixtures,compare}.ts`:
  - fixture loader and validation, ingest through production, narration-mismatch check;
  - pure helpers: RGB sheets, a 5x7 bitmap font (ffmpeg here has no `drawtext`), motion-energy meter and summary.
  - Not exported from `index.ts`; the script loads `dist/benchmark` directly.
- `packages/video-engine/src/benchmark/fixtures/smoke.json`: covers stage, camera, finish, transition, focus, cues, intent, choreography, cast and a character.
- `workspace/review-packages/phase-7/README.md`.

## Commands
```bash
pnpm build:packages
node scripts/phase7-benchmark.mjs fixture smoke --run smoke-v1
node scripts/phase7-benchmark.mjs rerender-project 90e648d5-a889-4a11-80d6-30a9ed94178a --name gravity --run phase7-wip --label phase7-wip --at 1,4,7,10,13,16,19,22,25,28,31,34,37,40,43,46,50,54,57
node scripts/phase7-benchmark.mjs rerender-project 183d2d3f-d4d9-4a84-baaf-3f963f2cee27 --name physiology-en --run phase7-wip --label phase7-wip --at 15,29,33,36,43,50,57,64,71,78,92,127,134,138
pnpm --filter @vf/api build
node scripts/phase7-benchmark.mjs rerender-project 90e648d5-… --via api --review deterministic --name gravity --run phase7-wip-api --label phase7-wip-api --at <gravity list>
```
The API job succeeded, but the harness then crashed on a frame-stamp bug, which I fixed. I packaged the finished job with `--adopt 53f6d6f2-67ef-4e1d-ac18-f30d1e86b012`.

## Outputs (`workspace/review-packages/phase-7/<name>/<run>/`)
- Every run: `final.mp4`, `timeline.json`, `preflight.json`, `studio-plan.json`, `frames/`, `run.json`.
- Re-render runs also have `original.mp4` (a hard link to the baseline) and `compare/`:
  - `sheet-<t>.png` and `motion-<t>.png` (4 frames, 0.25 s apart), `overview.png`;
  - `motion-energy.{json,csv}`, `compare.json`.

| run | new VideoVersion | final | render | wall |
|---|---|---|---|---|
| gravity/phase7-wip | v2 `65a9f8a1-c6ae-4805-8f9b-597ae3311a26` | 1080x1920, 57.59 s (same as the original) | 23.2 s | 31 s |
| physiology-en/phase7-wip | v2 `fbb71cad-8bfc-419d-acf6-a03fbd47b3ea` | 1080x1920, 139.63 s (same as the original) | 52.6 s | 68 s |
| gravity/phase7-wip-api | v3 `53f6d6f2-67ef-4e1d-ac18-f30d1e86b012` | 56.55 s | 150 s | ~10.5 min (narration 7m51s) |
| smoke/smoke-v1 | (fixture) | 1920x1080, 15.0 s, with audio | 5.8 s | 19 s |

## Zero-AI evidence
- **Row counts:** each `run.json` records `aiInvocations` before and after the run.
  - Total: 43 → 43 in every run.
  - Per project: gravity 4 → 4, physiology 3 → 3.
- **API job log:** "Rendering again with checks on this computer only. No AI model will be called." The plan stage logged "No AI model was called".
- **Existing outputs:** each re-render snapshots every file under the project's `stages/` before and after (size and mtime). 0 files changed in all three runs (67 gravity files, 67 physiology, 115 for the API run). The original `final.mp4` files are intact.

## How it works
- **Default `--via engine`:**
  - Inputs: the baseline's saved repaired `studio-plan.json`, plus its `studio_narrate` `beats.json` and `voice.wav`, read-only. No TTS runs.
  - Compile and render: production `compileStudioTimeline` with preflight, then `getBundle`, then `renderTimelineVideo` (1080p final).
  - Audio: the original `mix.wav` is reused when the duration matches, which it did for both projects.
  - Storage: a new `projects/<p>/versions/<id>/` folder, plus a `video_versions` row (parent v1, status succeeded). The project's current version is left unchanged.
  - Review: compile-time preflight only.
- **`--via api`:** calls `POST versions/:id/studio/rerender`, then polls `jobs/:id`. If the API is not running, the script starts it on 127.0.0.1:4317 and stops it afterwards.

## Blockers and findings
1. **The API re-render cannot reuse narration.** `studio_narrate` is keyed on `planned.hash`, and a plan override changes that hash (the plan stage version also moved from 2 to 4). So narration runs again.
   - Here that meant Chatterbox: 7m51s and a different take.
   - Scene durations changed from [7.49, 7.61, 7.73, 7.65, 7.09, 7.37, 12.65] to [7.25, 6.97, 8.45, 7.77, 6.85, 8.17, 11.09].
   - The API sheets are therefore out of sync in time.
   - Fix (`studio-run.ts`, not mine): key narration on each scene's id and spokenText plus the voice settings.
   - The engine path is the faithful benchmark.
2. The API endpoint made v3 the gravity project's current version. v1 is preserved.
3. `pnpm -r typecheck` fails in motion-library (`resolveObjectName`, `./kits`). That is another agent's in-progress work. `build:packages` passes.
4. The bundle hash changed between my runs (other agents are editing motion-library). Each run rendered whatever was on disk at that moment.

## What the sheets show
- **Gravity:**
  - Fixed: aspect distortion. Ovals are now circles.
  - Improved: captions are 2-line pages that avoid the labels.
  - Regression: at 31–43 s the "planet" draws as a ringed Saturn. It was a black disk before, and should be Earth.
  - Motion energy (mean absolute frame difference, 0–255) fell from 0.179 to 0.137. Seconds below 0.05 rose from 13 to 18.
  - Holds at 16–18, 38–40, 49–51 and 55–57 s. The strips are almost identical across 0.75 s.
- **Physiology:**
  - Fixed: ellipses no longer distort, and the caption no longer covers "Lymph collects fluid" at 134 s.
  - Still overlapping: "Homeostasis", and "Tightness may ease" with "Improved oxygen delivery is unproven". Preflight reports 2 errors.
  - Motion energy fell from 0.83 to 0.71. About 5% of seconds are static.
- **Smoke:**
  - All Phase 7 fields survived ingest (`run.json.carried`).
  - Not drawn yet: stage kits, the character rig and the typewrite label. A `box` object draws as an envelope.
- **Overall:** the saved plans contain no stage or camera, so visible Phase 7 gains on these baselines need re-authored fixtures, for example gravity with `narration.mode: "reuse"`.
