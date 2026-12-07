# Architecture

## Overview

```
 Browser (React, Remotion Player)  ──HTTP/SSE──▶  NestJS API (127.0.0.1:4317)
                                                   │  SQLite (TypeORM)   workspace/db
                                                   │  JobsService: single-worker queue
                                                   ▼
                          16-stage pipeline (apps/api/src/pipeline/stages.ts)
       FFmpeg/FFprobe ── whisper.cpp ── Codex CLI ── video-engine ── Remotion renderer
                                                   ▼
                     workspace/projects/<projectId>/{source,stages,versions,jobs}
```

The packages form a strict dependency chain. `contracts` sits at the base. `media-processing`,
`transcription` and `ai-provider` depend only on it. `motion-library` contains the Remotion React
code shared by the in-browser Player and the server-side renderer. `video-engine` depends on all
of these, and the API depends on everything. The web app imports only `contracts` and
`motion-library`, which Vite aliases to their TypeScript sources.

## Editing operations

The editor is content-agnostic. Nothing in the pipeline assumes speech, a face or a presenter.
What gets done is decided per edit by thirteen independent operations (`OPERATION_IDS` in
`contracts/src/settings.ts`):

> transcription, captions, silenceRemoval, cuts, reframe, zooms, animations, illustrations,
> transitions, color, music, soundEffects, audioEnhance

Each operation has a mode in `GenerationSettings.operations`:

- **auto** (the default): the AI decides from the user's prompt.
- **on**: always applied.
- **off**: never applied.

The AI plan declares the operations it applies (`AiEditPlan.operations`). The prompt asks for
minimal intervention: only what was asked for or clearly implied, and nothing else after
restrictive wording such as "only" or "don't".

`validateAndRepairPlan` then enforces the operations deterministically, so the AI cannot
override the user:

1. `resolveOperations` applies the modes: off wins, on forces, auto follows the plan.
2. Capability checks follow:
   - captions need speech and transcription;
   - silence removal needs audio;
   - icons need illustrations;
   - highlights need captions.
3. Content belonging to a disabled operation is removed:
   - without cuts, the segments become the whole video, so the timeline is preserved;
   - without animations, illustrations, zooms, music, color, transitions or sound effects, the
     corresponding overlays, zooms, mood, grade, transition and effects are reset;
   - without audio processing, the original audio is passed through untouched.
4. The report records the final `applied` set, which the UI shows in the plan card.

Adding an operation means adding an id and metadata in `contracts`, a field in the plan schema,
gating in the validator, a line in the prompt template, and the effect in the timeline,
composition or audio mix.

## Pipeline

| # | Stage            | Scope   | Output                                                            |
|---|------------------|---------|-------------------------------------------------------------------|
| 1 | probe            | source  | `probe.json`: dimensions after rotation, fps, codecs. Audio is optional |
| 2 | normalize        | source  | `normalized.mp4`: CFR H.264, standard source fps kept (else 30), even dims, rotation baked in, silent track added when there is no audio |
| 3 | analyze_visual   | source  | `analysis.json` (scene changes, sampled frame times, pace) and `contact-sheet.jpg` |
| 4 | extract_audio    | source  | `speech.wav` (16 kHz mono). *Skipped* without audio, or when transcription and silence removal are both off |
| 5 | transcribe       | source  | `transcript.json`: word-level timestamps (whisper.cpp + DTW), optional script correction. *Skipped*, with an empty transcript, without audio or when transcription is off |
| 6 | detect_silence   | source  | `silences.json`. *Skipped*, with an empty list, without audio or when silence removal is off |
| 7 | plan             | version | `plan.json`: AI plan with operations and source-time ranges in seconds; the contact sheet is attached as an image |
| 8 | validate_plan    | version | `edit-plan.json` + `plan-report.json`: operations enforced, then clamping, merging and trimming |
| 9 | motion_assets    | version | resolved motion specs, music bed (library or synthesized), synthesized sound effects |
| 10 | timeline        | version | `timeline.json`: frames, fit/crop, cuts, overlays, zooms, transitions, sound effects, captions |
| 11 | captions        | version | `captions.srt` whenever there is speech; burned-in pages only with the captions operation. *Skipped* without speech |
| 12 | audio_mix       | version | `base.mp4`: cut video; audio untouched unless audio processing is applied; optional ducked music and sound effects |
| 13 | preview         | version | `preview.mp4` (short side 720) + stills of overlays and graphics  |
| 14 | quality_review  | version | `review.json`. Samples every custom graphic, then at most one localized repair patch. A finished render is not a passed review. Not repeated after a repair |
| 15 | validate_render | version | codecs, duration, unexpected blank frames (dark graphic backgrounds and fades are explained), audibility when the edit has audio |
| 16 | final_render    | version | `final.mp4` (short side 1080), CRF 18, fast-start remux           |
| 17 | export          | version | artifacts copied to `versions/<versionId>/`. No AI call           |

A stage that does not apply returns `{ skipped: reason }`, and the job marks it `skipped`.
Downstream stages read the empty outputs and carry on, so every video goes through the same
graph. Jobs created by an older pipeline version get missing stage rows added on their next run.

### Caching and idempotency

Each stage declares `inputs(ctx)`. The inputs contain the stage version, the settings that matter,
and the **hashes of upstream stage outputs**. The SHA-256 of the stable-stringified inputs is the
stage's cache key. Outputs live in `stages/<stage>/<hash>/`, and `stage.json` is written last with
an atomic rename. A stage whose marker exists, and whose optional `verify()` passes, is reported as
`cached` and not re-run. Because the keys chain like a Merkle tree, a revision that changes only
the instructions reuses probe, normalization, visual analysis, audio, transcription and silence detection, and
recomputes from `plan` onward. A transcript correction invalidates exactly the stages that depend on it.

Every stage's `apply()` runs on both fresh and cached results. It links database rows such as the
Transcript, EditingPlan and GeneratedAssets to the current version, so cached runs stay consistent.

### Jobs

`JobsService` runs one job at a time, each with its own `AbortController`. Cancelling kills child
processes (SIGTERM, then SIGKILL after 3 s). Retry re-queues the same job, and finished stages
come back from cache. On startup, jobs left in `running` are marked interrupted and, if enabled,
re-queued. Progress is persisted per stage and streamed over SSE (`/api/jobs/:id/events`), with a
snapshot on connect and a heartbeat every 15 s. Job logs are appended to `jobs/<jobId>.log`.

## AI planning

`video-engine/planning/prompt.ts` builds the prompt from `prompts/edit-plan.md`. It contains:

- the operation modes table, including capability notes such as "not possible: the video has no
  audio";
- a media summary: duration, resolution, fps, audio present or not, speech word count;
- the visual analysis: scene-change times and the contact-sheet frame times;
- the transcript, as `[index@seconds]word` tokens with `(pause N.Ns)` markers, or `(no speech)`.

The transcript, visuals, metadata and the attached image go inside delimited **untrusted data**
blocks, and any delimiter sequences inside them are neutralised. The model returns an
`AiEditPlan`:

- every time is in seconds of the source video, so plans work with or without speech;
- word indices appear only in caption highlights;
- the content comes from closed vocabularies: ten motion-scene types, 50 icon names, five
  transitions, five sound-effect kinds, and the music moods and colour grades.

So the plan cannot inject code, file paths or commands. Revisions include the previous plan and may
turn operations on or off only as the revision text asks.

`CodexCliProvider`:

- Runs `codex exec [--image=<contact-sheet>] --sandbox read-only --ephemeral --skip-git-repo-check
  --json --output-schema … --output-last-message … -c approval_policy="never" --ignore-user-config -`,
  with the prompt on stdin, from an empty scratch directory. Images use the single-token
  `--image=path` form because the flag is variadic and would otherwise consume the trailing `-`.
- Uses argument arrays and `shell: false`. It removes `OPENAI_API_KEY`, `CODEX_API_KEY`, `OPENAI_BASE_URL`
  and related variables from the child environment.
- Checks authentication only via `codex login status`. It never reads `~/.codex/auth.json`. API-key
  sessions are refused unless *Allow API-key authentication* is turned on.
- Validates the output with Zod. On failure it retries once, feeding the validation errors back
  into the prompt.
- Maps failures to `AUTH_REQUIRED`, `RATE_LIMITED`, `TIMEOUT`, `INVALID_OUTPUT` or `UNAVAILABLE`, each
  with a hint for the user.

The `AiProvider` interface (`health()`, `generateStructured()`) is deliberately small, so Ollama or
the OpenAI API can be added as new providers without changing the pipeline.

## Graphics coordinates

A graphic is a list of elements. `x`, `y`, `w` and `h` are fractions of the parent box, and the root parent is the frame. Rotation and scale happen around the element center. Paths use a 0–100 viewBox stretched onto that element, and motion samples the same stretched length. A `link` can attach a label, connect two anchors, or follow a path. The engine resolves those relationships. An invalid link is not drawn.

The model sends compact `nodes` (`kind`, `style`, `data`, `motion`). `ingestPlan` compiles them into elements. Plans that already contain `elements` render as before.

## Rendering

The composition (`motion-library/src/composition.tsx`) receives the `Timeline` (version 2) as
props. It layers, from the bottom:

1. The base video (`OffthreadVideo`):
   - `cover` when the aspect ratio is unchanged or reframing is applied, positioned at the
     plan's focus point;
   - otherwise `contain` over a blurred copy, so nothing is cropped.
2. Zoom transforms around each zoom's focus point.
3. The CSS colour grade, only when the color operation is applied.
4. The style look (vignette, letterbox, caption scrim), only when the color operation is applied.
5. The transition layer at cut joins, plus optional fade-in/out.
6. Overlay `Sequence`s, which may carry `lucide-react` icons.
7. Karaoke captions that avoid overlays and respect vertical-video safe areas.
8. An optional progress bar.

The output size follows the source (short side 1080) unless an aspect ratio is chosen. The frame
rate follows the normalized source. Hebrew renders right-to-left with Rubik or Heebo fonts, which
are bundled via `@fontsource`. The renderer bundles `motion-library/src/entry.ts` once per source hash
(`workspace/cache/remotion-bundle-<hash>`), and fetches `base.mp4` from the API's
`/api/media/stage/...` endpoint, which supports Range requests.

## Data model

SQLite entities in `apps/api/src/entities.ts`:

- **Project**: name, instructions, settings, current version
- **SourceMedia**: immutable original plus probe data and SHA-256
- **Transcript**: origin is whisper, script or user
- **EditingPlan**: raw and validated plan, report, provider and model
- **VideoVersion**: parent link, settings, revision text, plan override
- **RenderJob** and **ProcessingStage**: status, progress, input hash, error info, summary
- **GeneratedAsset**: artifacts per version
- **ApplicationSettings**

## Security

- The API binds to `127.0.0.1` only. A Host-header allowlist blocks DNS-rebinding attacks.
- All filesystem paths go through `WorkspaceService.inside()`, and identifiers must be UUIDs or hex
  hashes. Stage file names are checked against a whitelist.
- Uploads are limited by size (configurable) and extension, then probed. Anything without a
  usable video stream is rejected. An audio track is optional.
- No AI output is ever executed. Plans are data, validated and repaired before use.
