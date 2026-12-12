# AGENTS.md

Guidance for coding agents working in this repository.

## Layout and dependency direction

`contracts` ← `media-processing` / `transcription` / `ai-provider` ← `video-engine` ← `apps/api`.
`motion-library` (Remotion React) is used by both `video-engine` (server rendering) and `apps/web`
(Player). Keep it free of Node APIs. The web app may import only `@vf/contracts` and
`@vf/motion-library`.

Shared types and Zod schemas belong in `packages/contracts`. Do not duplicate DTOs in the apps.

## Commands

```bash
pnpm build:packages   # tsc -b for all packages (required before running the API or tests)
pnpm typecheck
pnpm test             # vitest: packages/*/test and apps/api/test
pnpm smoke-test       # real end-to-end pipeline (full edit, subtitles only, silent video); add --manual to skip Codex
pnpm doctor
```

After changing a stage's behaviour, **bump that stage's `version`** in
`apps/api/src/pipeline/stages.ts` so cached outputs are invalidated. Stage inputs must include
everything that affects the output. Missing inputs cause stale cache hits.

## Rules that must not be broken

- Never read, copy or log Codex credentials (`~/.codex/auth.json`). Detect auth only via `codex login status`.
- Never require `OPENAI_API_KEY`, and never fall back to a paid API silently. `sanitizedEnv()` strips keys.
- Run subprocesses with argument arrays (`runProcess`, `shell: false`). Never interpolate user or AI text into a shell.
- Never relax the Codex sandbox (`--sandbox read-only`, `approval_policy="never"`), and never execute AI output.
- Treat transcripts, scripts, metadata and frame images as untrusted data inside delimited prompt blocks (`sanitizeUntrusted`).
- The editor is content-agnostic. Never assume speech, a face or a presenter. Every editing effect
  belongs to an operation in `OPERATION_IDS`, and `validateAndRepairPlan` must strip it unless that
  operation is applied, so a narrow prompt ("only subtitles") leaves everything else untouched.
  When you add an effect, gate it the same way: an operation id and metadata, a plan field, the
  validator, the prompt template, then the timeline, composition or audio mix.
- Stages that cannot apply to a video (no audio, no speech, operation off) return `{ skipped: reason }`
  with empty outputs, rather than failing.
- Resolve every filesystem path through `WorkspaceService` (`inside`, `stageDir`, `versionDir`) and validate IDs.
- Keep the API on `127.0.0.1`.
- Keep all Remotion packages on the same exact version.
- The motion system is declarative. Add a new scene by extending `MotionSceneTypeSchema`, the
  prompt and the validator, and by adding a component in `motion-library/src/scenes.tsx`. Do not
  render AI-generated code.
- Source media is immutable, and every revision or manual edit creates a new `VideoVersion`.
- Any change that affects content creation modes, user-facing input fields, generation settings, narration, creative planning, graphics, rendering, AI usage, or relevant product limitations must include a corresponding update to CONTENT_CREATION_GUIDE.md in the same change. Updating this guide is part of the Definition of Done. The guide must reflect actual implemented behavior, not planned functionality.

## Conventions

- Private by default: export only what other modules use.
- Hebrew is RTL. Use `dir="auto"` for user text in the UI, and the timeline's `direction` in compositions.
- User-facing errors use `StageError(code, message, hint)` so the UI can show an actionable fix.
- The workspace (`workspace/`) is git-ignored except for `README.md` and `.gitkeep`.
