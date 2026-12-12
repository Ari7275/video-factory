# Phase 7 progress — visual excellence

Status on 12 Dec 2026: **paused at a stable checkpoint** at the user's request ("finish the fixes, give me something
that works now, stabilize; do not continue on everything"). The original brief is the attachment
`VIDEO_FACTORY_PHASE_7_FULL_PROMPT.txt` (Phase 7 mission + "actual production evidence" addendum + a later request to
evaluate open-source graphics libraries before building infrastructure).

## Branches

| Branch | State |
| --- | --- |
| `feature/phase-7-visual-excellence` | **Stable.** Builds, `pnpm test` (35 files, 372 tests) and `pnpm -r --parallel typecheck` pass. Not pushed, not merged. |
| `wip/phase7-wave2b-visual-systems` | **Unfinished, unreviewed.** Wave 2b was stopped mid-run: stage kits, illustrated object library v2 + asset registry, character rig. Saved only so the work is not lost. Do not merge as is. |

No runtime AI was used during Phase 7 development. `ai_invocations` stayed at 43 rows throughout.

## What works now (verified)

### Playable improved versions of the two baselines (zero AI)
Originals are untouched (version 1 of each project; also `~/Downloads/*-v1-final.mp4`).

| Project | New version | Notes |
| --- | --- | --- |
| FIVE SECONDS WITHOUT GRAVITY `90e648d5…` | v5 `phase7-stable-prerepair` (from the plan before the old AI repair) and v4 `phase7-stable` (from the repaired plan) | Same original Chatterbox voice, 57.59 s. |
| physiology en test `183d2d3f…` | v4 `phase7-stable-prerepair` (recommended) and v3 `phase7-stable` | Same voice, 139.63 s. |

Copies and before/after sheets at matching timestamps are in `workspace/review-packages/phase-7/<name>/<run>/`
(`final.mp4`, `compare/overview.png`, `compare/sheet-*.png`, `compare/motion-*.png`, `run.json`).
Each project's *current version* now points to the latest re-render; version 1 is still listed and playable.

Visible fixes confirmed in frames: no black Earth, round circles instead of capsules, no dark rectangles behind round
shapes, smooth curves (no zigzag nerves), arrowheads appear with their line, outline-only frames, captions moved off
diagrams (puddle/street at 10–13 s, pressure labels, lymph box, tissue cell), "Homeostasis" no longer on
"Sensing and control" at 15 s, no text pile-up at 134–138 s (pre-repair versions).

**Not improved yet:** the drawings are still flat diagrams/icons with long static holds. That is the Wave 2b work
(environments, camera, illustrated objects, characters) and the planner rewrite, which have not landed.

### Engine changes on the stable branch
1. **Contract (wave 1):** optional `stage`, `camera`, `finish`, `transition`, `focus`, `cues`, `intent`, `cast`, element
   `depth/aspect/role/variant/state/poses/expressions/colors/choreo`, `character` type; pure `contracts/choreography.ts`
   (motion presets, camera, parallax, cue resolution). The renderer does **not yet draw** stage/camera/characters
   (Wave 2b). Old plans resolve identically (regression test against a frozen legacy resolver).
2. **One safe-area + caption system:** `contracts/safe-area.ts`, `text-metrics.ts`, generated font metrics
   (`scripts/gen-font-metrics.mjs`). Measured 2-line balanced pages, preset-aware, never across scene boundaries;
   landscape captions ≈5% of height; portrait plate above platform UI. Studio honors captions Off.
3. **Collision preflight at compose** (`packages/video-engine/src/layout/`): samples every 3rd frame; ladder = caption
   anchor per page → move coherent cluster → scale scene → reflow text → report. Labels never detached. Writes
   `preflight.json`; issues feed review. Saved timelines: critical caption collisions gravity 8→0, physiology 33→0.
4. **Renderer fixes:** SVG gradients, shape-following shadows, `fill:null` outlines, SVG ellipses + circle rule (15%),
   arrowheads grow with draw, adaptive curve flattening, consistent path stroke unit, default planet without ring,
   shared paint allowlist (`contracts/paint.ts`).
5. **Review/repair:** compact repair digest (no truncated JSON), Codex runs from an empty temp dir and is aborted on
   any tool use (root cause of 250k–460k-token repairs), rollback when verification fails, per-finding verification,
   scoped suppression, risk-driven review frames (≥720 px, up to 12, 2–3 images), timing findings non-repairable,
   per-job token ceiling, call count survives Retry, `sanitizeUntrusted` everywhere, failed review no longer fails render.
6. **Zero-AI re-render:** `POST /api/versions/:id/studio/rerender {review:'none'|'deterministic', plan?}`; web
   "Update the video" and "Re-render without AI". **Narration is reused** when the spoken words are unchanged
   (`narrationKey` + reuse of earlier matching narration) — before this fix a re-render re-synthesized Chatterbox
   (~8 min, different take, different timing). Re-render now takes ~3 min for gravity.
7. **Benchmark harness:** `scripts/phase7-benchmark.mjs` (`rerender-project`, `fixture`, `compare`; `--plan` to render a
   chosen saved plan). See `workspace/review-packages/phase-7/README.md`.
8. Stage versions bumped (studio plan 4, narrate 3, compose 5, review 4, render 5; footage stages too).
9. `CONTENT_CREATION_GUIDE.md` updated for everything above.

## How to verify quickly
```bash
pnpm build:packages && pnpm --filter @vf/api build
pnpm test && pnpm -r --parallel typecheck
# zero-AI re-render through the real API (creates a new version; prints ai_invocations before/after)
P=183d2d3f-d4d9-4a84-baaf-3f963f2cee27
V=$(sqlite3 workspace/db/video-factory.sqlite "select id from video_versions where projectId='$P' and number=1")
node scripts/phase7-benchmark.mjs rerender-project $P --version $V --via api --review deterministic \
  --plan workspace/projects/$P/stages/studio_plan/91d14fa53f7f7578/studio-plan.json \
  --name physiology-en --run check --label phase7-check --at 15,92,127,136
```

## Known issues on the stable branch
- Preflight reports but does not fix text-on-text overlaps and low contrast (e.g. "Sensory receptor" 2.8:1).
- Cluster moves are vertical only; caption anchor flips bottom→top cut instead of easing (intentional).
- Renderer ignores `leadInFrames`, camera, stage, focus, characters, reveal/glow (contract-only until Wave 2b).
- Studio review still runs the legacy `CAPTION_BAND` check alongside preflight issues (deduped, may disagree).
- The planner prompt (`prompts/studio-plan.md`) still says "bottom 18%" and does not know the new fields;
  `describeSafeAreas` exists but is not wired into it.
- Re-rendering the AI-repaired plan keeps the old repair's mistakes; the pre-repair plan + preflight looks better.
- API re-render makes the new version current (original stays available).

## Next steps (in order) when work resumes
1. Finish **Wave 2b** from `wip/phase7-wave2b-visual-systems` (rebase onto the stable branch, build, review, visual
   critique): stage kits + camera + finish + transitions (`@remotion/transitions`, `@remotion/paths`), object library
   v2 + asset registry, character rig + DiceBear busts. Interfaces: `docs/phase-7/WAVE2B_INTERFACES.md`.
   Also: `gl: 'angle'` render option (5.5× faster SVG renders, `docs/phase-7/LIBRARY_DECISIONS.md` §0).
2. Gentle default camera drift so no scene is static; fix text-on-text overlap correction.
3. Rewrite `prompts/studio-plan.md` (scene intent, genre strategies, `{{SAFE_AREA}}`, new wire per `docs/phase-7/WIRE_REFERENCE.md`).
4. Benchmarks: re-authored gravity + physiology fixtures using the original narration, a cinematic character story,
   a product reveal; render ≥3 improvement loops with `compare`.
5. Optional 3D preset layer (three + @react-three/fiber + @remotion/three, `docs/phase-7/LIBRARY_DECISIONS.md` A8).
6. Final review, guide update, review package, instructions for an authorized real AI production test.

## Reference documents
- `docs/phase-7/PHASE7_ARCHITECTURE.md`, `LIBRARY_DECISIONS.md`, `WAVE2B_INTERFACES.md`, `WIRE_REFERENCE.md`
- `docs/phase-7/reports/`: baselines (gravity, physiology, other), audits (renderer, captions, review), motion research,
  library evaluations (3d, 2d, motion, assets), benchmark harness. Image paths inside reports point to a temporary
  scratch folder and may no longer exist; the comparison sheets under `workspace/review-packages/phase-7/` persist.
