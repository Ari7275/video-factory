# Troubleshooting

Start with `pnpm doctor` (or **Settings → Health**). Every failed check includes a fix.

## Codex / AI planning

| Symptom | Fix |
|---|---|
| `AUTH_REQUIRED: Codex is not signed in` | Run `codex login` in a terminal and choose *Sign in with ChatGPT*, then click **Retry**. |
| `PAID_API_BLOCKED` | Codex is signed in with an API key. Run `codex logout && codex login` with ChatGPT, or enable *Allow API-key authentication* in Settings if you really want API billing. |
| `RATE_LIMITED` | Your ChatGPT plan's Codex usage limit was hit. Wait, or switch to *Manual JSON import*. |
| `TIMEOUT` | Raise *Timeout* in Settings or lower *Reasoning effort*. Long videos produce long prompts. |
| `INVALID_OUTPUT` twice | Try again with *Force a fresh AI plan*, or import the plan manually. |
| Codex CLI not found | Install it (`npm i -g @openai/codex`), or set *Codex binary path*. The ChatGPT app's bundled CLI is found automatically. |
| A model override fails | Clear *Codex model override* to use the CLI default. |

The manual fallback, **Settings → AI provider → Manual JSON import**, pauses at planning. Copy the
prompt and schema shown in the dialog into any assistant, paste the JSON back, and rendering
continues.

## Transcription

- **Model missing:** Settings → Health → *Download*, or run `pnpm setup`. Interrupted downloads
  resume. Models are stored in `workspace/models/`.
- **`whisper-cli` not found:** `brew install whisper-cpp`, or set its path in Settings.
- **Wrong language detected:** set the project language explicitly (Hebrew or English) instead of Auto.
- **Misspelled names or terms:** paste the original script in the project settings, or fix the
  words in the **Transcript** tab.

## Media

- **"Unsupported file type":** use mp4, mov, m4v, webm or mkv.
- **Video without audio or speech:** supported. Audio extraction, transcription, silence detection
  and captions are marked *Skipped*, and a silent AAC track is added so the export plays
  everywhere. If music or noise was transcribed as words, plan validation treats fewer than two
  words, or a mean confidence below 0.4, as "no speech".
- **File too large:** raise *Max upload size* in Settings.
- **Sideways phone video:** rotation metadata is applied automatically during normalization.
  If the output still looks wrong, re-export the clip from Photos.

## Rendering

- **Remotion browser download fails:** run `cd packages/video-engine && node -e "require('@remotion/renderer').ensureBrowser()"`.
  It needs network access the first time.
- **Fonts missing in renders:** run `pnpm install`. The fonts ship in `@fontsource/*` packages.
- **Slow renders:** set *Render concurrency* (start with the number of performance cores), and
  close other heavy apps.
- **Render validation failed:** open `validation-report.json` from the Export tab. Every check
  states what was measured.

## The edit did more (or less) than I asked

- Open the **Preview** tab. The plan card lists which operations were applied, and its notes say
  why some were skipped (for example, "Captions were requested but no speech was found").
- To guarantee an operation is never applied, set it to **Off** in the project's generation
  settings. Off always wins over the AI. **On** forces it.
- A duration limit is only enforced when cutting is applied, so the original timeline is never cut
  to fit a limit you didn't ask for.
- Changing the aspect ratio without asking for reframing letterboxes the video over a blurred fill.
  Ask to "crop" or "reframe" (or set Reframing to On) to fill the frame around the AI's chosen focus point.

## Jobs and state

- **Server restarted mid-job:** with *Resume interrupted jobs* on (the default), the job resumes,
  and finished stages are reused from cache.
- **Stuck in "Queued":** only one job runs at a time. Cancel the running one, or wait for it to finish.
- **Start fresh:** stop the server and delete `workspace/db/video-factory.sqlite`. Projects on
  disk stay, but they are no longer listed. To reclaim all space, delete `workspace/projects/` too.
- **Port in use:** set `VF_API_PORT` / `VF_WEB_PORT`.
