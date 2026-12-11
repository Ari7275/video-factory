# Phase 6 progress

Branch: `feature/creative-studio` (same commit as `main` at the start of this work: `575ef72`). Implementation below is uncommitted. Do not merge to `main` until a real video from this path has been watched.

## Completed

- Checkpoint 1, partial. The existing editor, job runner, and renderer stay the foundation. Footage jobs still run the original 17 stages.
- A local studio path that does not call a model:
  - Document text from PDF, plain text, Markdown, DOCX, and PPTX. Empty or scanned PDFs are reported. OCR is not pretended.
  - A storyboard built only from the user’s words (`planStudioLocal`). It does not paraphrase and does not invent claims.
  - Optional macOS `say` narration, or an uploaded recording, or on-screen text only.
  - Optional local music bed, or none.
  - The existing Remotion timeline and renderer. No second renderer.
- Contracts: `packages/contracts/src/studio.ts`. Artifact names `studio-plan.json`, `studio-sections.json`, `studio-timings.json`.
- Job kind `studio` with stages `studio_ingest`, `studio_plan`, `studio_narrate`, `studio_compose`, `studio_render`.
- API: `PUT/GET /api/projects/:id/studio`, `POST /api/projects/:id/assets`, `POST /api/projects/:id/studio/generate`, `GET/PUT /api/versions/:id/studio-plan`.
- Editing scene title and spoken text creates a new version and re-renders with no model call.
- First UI pass: creation starts from Footage, Recording, Document, or Words. Progress copy says when an AI account is used. Studio videos say they are not.

## Architecture decisions

- Studio state lives in `projects/<id>/studio/` (brief, asset manifest, files). No new database tables. Footage projects are unchanged.
- `planning: "provider"` is stored in the brief schema and refused. Nothing in this path calls Codex.
- Scene `subject` stays null. There is no keyword routing from words like “heart” to an anatomical object.
- “Source” aspect ratio for a generated video becomes 16:9, because there is no camera frame.
- A flat color plate is the timeline’s `base.mp4`. Scenes are the existing motion cards on top of it.
- Photos and extra videos are stored and are not placed in the picture.
- Intelligence profiles (Economy / Balanced / Studio Quality) are not a control yet. A control that did not change behavior would be misleading. Studio jobs are local. Footage jobs keep today’s AI planning and review.
- Script writing that adds facts is not implemented. The words on screen are the user’s words or the extracted document.

## Tests

`pnpm test` on 11 Dec 2026: 13 files, 128 tests, all passed (was 119 before this work).

Covered: Hebrew and English text extraction, markdown headings, a one-page PDF, an empty PDF, a DOCX paragraph, grounded storyboard text, duration fitting, recording timing, Hebrew timeline direction, and studio stages staying out of footage jobs.

Browser, 11 Dec 2026, app at `http://127.0.0.1:5317`:

- Library loads existing footage projects.
- New video: Footage, Recording, Document, and Words. The Words path no longer dumps a raw extension list over the button. The action stays on screen.
- Created “Coffee” from the sentence “Beans are roasted. Hot water extracts the flavor. Pour slowly.” Text on screen, music off, 30 seconds. No model call. The job log says so.
- Finished file: `workspace/projects/fa00cda2-cde1-49dc-88e9-26139a3d8b6b/stages/studio_render/68b6c2689eb86407/final.mp4`. FFprobe: H.264, 1920×1080, 30 fps, 30.000 s, no audio (that was the chosen setting).
- Frames at 2s and 8s: `workspace/review-packages/phase-6-creative-studio/coffee-frame.png` and `coffee-frame-8.png`. They show a title card, “Coffee”, a gold rule, and a caption line. They are not an illustrated explanation.
- Captions tab tells the user to edit scenes. Changes tab does the same and does not pretend a footage-style AI revision exists.

Not exercised in the browser: a document upload, a recording plus Whisper, spoken narration, music on, scene-text re-render, or the Export button click. The MP4 itself is on disk.

## Known defects

- Generated scenes are the existing title and card layouts on a flat background. They are not anatomical illustrations.
- Word timing for synthesized speech is proportional to word length, not forced alignment.
- Hebrew speech fails clearly if the Mac has no Hebrew voice.
- Scene text edits do not yet offer word-level caption edits.
- Natural-language revision still requires a footage editing plan. Studio videos are changed from the scene list.
- The live player shows the color plate under the scenes. The final file burns the scenes in.
- `studio_render` must be able to fetch `base.mp4` from the local API while it renders.

## Next step

Render a document with several sections and the voice on, watch that file, and only then add richer scene layouts. Do not call Codex. Do not treat the Coffee title card as a finished educational video.

## UX iteration log

- Pass 1, library and new-video form. The Words form hid “Make the video” under a drop zone that printed every file extension. Library status badges sat on people’s faces. Fixed: Words attaches a file only if asked, extensions are written in words, the action bar stays on screen, and the duration sits in the corner of a card.
- Pass 2, real create and progress. “Coffee” went from the form to a five-step progress list in plain language, with an explicit “No AI model is called.” One summary said “1 scenes”; the next run says “1 scene”.
- Pass 3, the finished workspace. The picture is a title card plus captions. The live player opens at the start of the entrance animation, which is a black frame, so a words video now opens about a second in. Scene text is editable. Captions and Changes point there instead of offering a dead transcript or a fake AI revision.

An independent review subagent was not run.
