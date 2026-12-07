# Video Factory

A local-first, prompt-driven AI video editor for any kind of footage: talking heads, interviews,
tutorials, screen recordings, outdoor and full-body shots, b-roll, and videos with no speech or no
person at all. Upload a video, describe the edit in plain language (Hebrew or English), and get an
edited MP4 rendered with Remotion on your own Mac.

**Your prompt decides what happens.** Every editing operation is optional and independently
configurable: captions, transcription, silence removal, cuts, reframing and cropping, zooms,
animations, illustrations, transitions, color adjustments, music, sound effects and audio
processing. Ask for "only subtitles" and the original picture, timing and audio stay untouched,
with only subtitles added. Ask for animations without cuts and the original timeline is kept.
Nothing assumes a face or a presenter, and stages that need speech are skipped when there is none.

Everything runs locally: FFmpeg, whisper.cpp, Remotion, SQLite and the filesystem. Editing
decisions come from the **Codex CLI** using your ChatGPT sign-in. No API key is required, and
paid API usage is refused unless you explicitly allow it. With no AI available, you can still
edit by importing a plan as JSON (Manual JSON provider).

Codex can receive the editing instructions, the transcript, a contact sheet of source frames,
the editing plan, and a few rendered preview frames. Source frames and preview frames can each
be turned off in Settings; the plan is then less aware of the picture, and a review without
frames is not a visual review. The original file is not uploaded as a whole. Authentication
tokens are never read or stored by Video Factory.

A job may make one planning request, one preview review, and one localized repair, and those calls share
a limit (four attempts by default, including retries). The repair changes the scenes a finding names.
It does not regenerate the whole plan. Account usage is read from the Codex app
server with `account/rateLimits/read` and does not start a generation. The AI Usage page shows
that account window next to the invocations this app actually recorded. Token counts are not the
same thing as the subscription percentage. Re-exporting an unchanged version does not call the AI.

## Requirements

- macOS on Apple Silicon (tested on M5 / 24 GB, macOS 27)
- Node.js 22+ and pnpm 10+ (`corepack enable`)
- Homebrew (setup installs `ffmpeg` and `whisper-cpp`)
- Codex CLI, signed in with `codex login`. The CLI bundled with the ChatGPT desktop app is detected automatically.
- About 3 GB of disk for the Whisper model and the Remotion headless browser

## Quick start

```bash
pnpm setup         # brew deps, pnpm install, build, Whisper model, Remotion browser, doctor
pnpm dev           # http://127.0.0.1:5317  (API on 127.0.0.1:4317)
```

Production-style run (single server that also serves the built UI):

```bash
pnpm build && pnpm start   # http://127.0.0.1:4317
```

| Command           | What it does                                                                   |
| ----------------- | ------------------------------------------------------------------------------ |
| `pnpm setup`      | One-time machine setup (`scripts/setup.sh`)                                    |
| `pnpm doctor`     | Dependency and auth health check (same checks as Settings → Health)            |
| `pnpm dev`        | Watch-builds packages and API, restarts the server, runs Vite with HMR         |
| `pnpm test`       | Unit tests (plan validation, cuts, captions, alignment, parsers, Codex args, path safety) |
| `pnpm typecheck`  | Type-checks every package and app                                              |
| `pnpm build`      | Builds packages, API and web                                                   |
| `pnpm smoke-test` | Full real pipeline in an isolated workspace on three scenarios: a narrated video with a broad edit, the same video with subtitles only (duration, picture and audio must be preserved), and a silent test pattern with no person where only a title is added. `--manual` forces the offline path |

## Using it

1. **New project**: drop a video (mp4/mov/m4v/webm/mkv, with or without audio) and write
   instructions, e.g. *"Only add subtitles"*, *"Add animated titles and icons, don't cut
   anything"* or *"Cut the boring parts, add transitions, upbeat music and a warm grade"*.
   Optionally set:
   - the output aspect ratio. *Original* is the default. Changing it letterboxes the video over a
     blurred fill, unless you ask for reframing, which crops around a focus point the AI picks
     from the frames.
   - the style and animation intensity.
   - a duration limit, which is only enforced when cutting is part of the edit.
   - an original script, which corrects Whisper's spelling without changing timing.
   - per-operation overrides. Each operation is **Auto** (follow the prompt), **On** (always) or
     **Off** (never, whatever the AI says).
2. **Processing**: watch 16 stages with live logs. You can cancel or retry. Stages that don't
   apply (for example, transcription for a video without audio) are marked *Skipped*. Completed
   stages are cached, so retries and revisions only redo what changed.
3. **Preview & timeline**: a live Remotion Player renders the exact composition used for the
   final export, alongside the rendered 720p preview and final MP4. A multi-track timeline (cuts,
   motion, zooms, captions, and an effects track for transitions and sound effects) supports
   click-to-seek. The plan card lists which operations were applied and which were skipped. You
   can optionally edit or remove motion scenes and apply the changes as a new version.
4. **Transcript**: fix misrecognised words. Corrections flow into captions, SRT and future plans.
   Choose *Save & re-render* to produce a new version.
5. **Revise**: ask for changes in natural language. Each revision is a new immutable version, and
   the previous ones stay available under **Versions**.
6. **Export**: download `final.mp4` (H.264/AAC/yuv420p, fast-start), `preview.mp4`,
   `captions.srt`, `transcript.json`, `edit-plan.json`, `validation-report.json` and `thumbnail.png`.
   `captions.srt` is exported whenever there is speech, even if captions are not burned in. It is
   omitted for videos without speech, and `transcript.json` is then empty.

### Without Codex

If Codex isn't signed in, generation fails at the planning stage with an actionable
`AUTH_REQUIRED` error. You can also switch **Settings → AI provider** to *Manual JSON import*. The
pipeline then pauses at planning and shows a ready-made prompt and JSON schema. Paste them into
any assistant, paste the JSON back, and rendering continues.

## Repository layout

```
apps/web                 React + Vite + Tailwind UI (shadcn-style components, Remotion Player)
apps/api                 NestJS API, SQLite/TypeORM, job queue, 16-stage cached pipeline
packages/contracts       Zod schemas and DTOs shared by UI, API and renderer
packages/media-processing  FFmpeg/FFprobe wrappers, safe subprocess runner
packages/transcription   whisper.cpp integration, segmenting, script alignment, model download
packages/ai-provider     Codex CLI provider, manual JSON provider, test mock
packages/motion-library  Remotion composition, motion scenes, captions (RTL-aware)
packages/video-engine    Plan prompt/validation, cut list, captions/SRT, timeline, Remotion rendering
prompts/                 Editing-plan prompt template
scripts/                 setup, doctor, dev, smoke-test
workspace/               Local data: DB, models, projects, renders (git-ignored)
```

See [docs/architecture.md](docs/architecture.md) and [docs/troubleshooting.md](docs/troubleshooting.md).

## Deviations from the original specification

- **TypeScript 5.9** instead of the newest major, because NestJS/TypeORM decorator metadata
  (`emitDecoratorMetadata`) needs it.
- **TypeORM `synchronize: true`** instead of migrations. This is a single-user local app, and the schema is
  created and updated automatically on start.
- **shadcn/ui components are hand-written** in shadcn style on Radix primitives (`apps/web/src/components/ui.tsx`)
  rather than generated with the shadcn CLI, because the CLI requires network templates and interactive prompts.
- **whisper.cpp comes from Homebrew** (`whisper-cli`, Metal-accelerated) rather than being compiled in-repo.
  The default model is `large-v3-turbo`, chosen for Hebrew quality at good speed.
- **Background music** comes from your own library (`workspace/music/<mood>/*.mp3|m4a|wav`) when present.
  Otherwise a royalty-free ambient bed is synthesized locally with FFmpeg. No music is bundled or downloaded.
- **The Codex binary** is auto-detected on `PATH` and inside `ChatGPT.app`/`Codex.app`. The provider
  uses `codex exec` with `--sandbox read-only`, `--ephemeral`, `--output-schema` and
  `approval_policy="never"`, as verified against the installed CLI (0.174).
- **Visual effects are declarative** rather than AI-generated code, as the security requirements prefer:
  - ten validated motion-scene types, including `illustration`;
  - a closed set of 50 icons;
  - zooms with a focus point;
  - five transition styles;
  - seven colour grades.
- **Illustrations are animated icons** (from `lucide-react`), not generated images, so they stay
  local, fast and license-clean.
- **Sound effects are synthesized locally** with FFmpeg (whoosh, pop, click, ding, riser). None are
  bundled or downloaded.
- **Visual understanding comes from a contact sheet.** Up to 12 frames sampled across the video,
  plus FFmpeg scene-change detection, are attached to the Codex request as one image (`--image`).
  This is how the AI decides placement, zoom focus and reframing without assuming a face is present.
  There is no local face or object tracker, so reframing uses one focus point per video rather
  than tracking motion.
- **Transitions are drawn over the assembled cut** (fade, dip to black, flash, whip) rather than as
  true cross-dissolves between overlapping clips. This keeps the audio/video assembly a single,
  verifiable FFmpeg pass.
- **Standard frame rates are preserved** (23.976 → 24, 25, 29.97 → 30, 50, 59.94 → 60). Anything
  else is normalized to 30 fps. Videos without audio get a silent track so every export has AAC audio.
