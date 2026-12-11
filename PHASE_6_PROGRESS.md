# Phase 6 progress

Branch: `feature/creative-studio`. Not merged to `main`.

## What is working

Studio projects can be planned in two explicit ways.

- **On this computer.** The storyboard is the user's own words. Scenes are text cards. No model is called. This remains the offline and test path.
- **AI planner.** One consolidated call to the configured provider (Codex in this app) returns an interpretation, a narration script, a creative direction, and semantic graphics. Those graphics are compiled with the existing node compiler and drawn by the existing Remotion graphics renderer. A source video is not required and a flat color video is not used as footage.

Creative instructions are a separate field from the source document, recording, or script. They are stored on the brief and sent to the planner. Offline planning keeps them and says it does not rewrite the source.

Intelligence profiles:

- Economy: one planning call, no review.
- Balanced and Studio Quality: at most four calls (plan, review, one repair, one verification). Studio Quality asks for a denser picture. It does not raise the call ceiling. The job also respects the app-wide maximum, so footage jobs are not given a higher budget.

Narration uses macOS `say` when asked, or an uploaded recording. Scene lengths follow the measured audio. If a local Whisper model is present, captions are aligned to the recognized words; otherwise words are spaced by length inside each measured line. Hebrew speech on this Mac is Carmit (`he_IL`). The installed assets are compact, super-compact, and enhanced — not a separate premium neural voice — so Hebrew narration sounds synthetic.

Review of a provider-planned video reuses the existing review, repair, and verification schemas. The status stays honest. A finished file with open findings is not labeled passed.

## Deterministic fixture

`packages/video-engine/src/studio/fixtures/library-catalog.ts` is a provider-shaped response, not a second renderer. Tests compile it with `ingestStudioProviderPlan` and `compileStudioTimeline`. A local render of that path is:

`workspace/review-packages/phase-6-illustrated/catalog.mp4`

45 seconds, 1280×720, H.264, with narration and music. Five scenes: shelves and a moving mark, a three-step flow, a call-number diagram, a narrowing bar chart, and a comparison. It is not a title card. It is not model output.

## Real AI acceptance run

One Codex production run. No further model calls were made after it.

- Project: Physiology and massage (`8bbbf4a1-a3ec-49d9-a9a9-ec3a80763203`)
- Source: `/Users/arivainer/Downloads/CONTACTTO_physiology_updated.pdf` (26 pages, text extracted with spaces restored between Hebrew runs)
- Profile: Balanced. Cap: 4. Language: Hebrew. Narration: Carmit. Target: 90 seconds.
- Creative instructions were separate from the PDF and asked for calm scientific diagrams, no medical advice, and no cure claims.
- Job `11080514-5556-4e16-8066-5bcff5d55bb5`, 11 Dec 2026, about 20:00–20:07 local time. Wall clock from the successful retry to the finished file: about 6 minutes 42 seconds. The first attempt failed before any model call because `studio_review` was missing from the compiled stage list; that crash used zero tokens.

Calls, all successful, none retried:

| Stage | Time | Input tokens | Cached input | Output tokens |
| --- | ---: | ---: | ---: | ---: |
| Plan | 193 s | 21,053 | 0 | 9,464 |
| Review | 30 s | 22,856 | 0 | 1,298 |
| Repair | 74 s | 249,938 | 210,560 | 2,370 |
| Verify | 12 s | 19,310 | 0 | 377 |

The repair request is far larger than the plan. Most of that input was reported as cached. It is still the wrong size for a localized repair and should be reduced before another production run.

Output file:

`workspace/projects/8bbbf4a1-a3ec-49d9-a9a9-ec3a80763203/stages/studio_render/d497b6496d168cf3/final.mp4`

H.264, AAC, 1920×1080, 30 fps, 93.556 seconds, audio present. Validation checks for picture, duration, audio, and illustrated scenes passed. Quality state: **unresolved**. The review was not labeled passed.

The plan is a Hebrew educational thread through five body systems, with an interpretation that lists what was left out. Six graphics use the scientific look: a homeostasis loop, a blood-flow diagram, a lymph return diagram, skin receptors to the nervous system, muscle–tendon–joint, and a closing map of the five systems. They are schematic diagrams, not title cards, and they are not keyword objects such as a heart icon.

Frames inspected at 8, 22, 38, 52, 70, and 86 seconds are in `workspace/review-packages/phase-6-ai/`.

What holds up: Hebrew titles are dark and readable, relationships are drawn with boxes, arrows, and a consistent amber / teal / blue language, the narration matches the diagrams at a teaching level, and the script avoids treatment claims. Whisper alignment was used for the captions.

What does not: captions are white footage-style type on a near-white field, so the review's contrast error is visible. Two caption groups cross sentence boundaries. The lymph diagram simplifies a two-step path into arrows that are easy to over-read. The file is about 3.6 seconds past the 90 second target because the measured Carmit reading ran long. Verification did not confirm the repair. Still frames do not prove motion smoothness or audio sync.

A caption plate for videos with no source footage is now in the renderer so the next generated video does not put white type on a light diagram. The acceptance file above was not re-rendered after that change, so the evaluated MP4 still shows the original captions.

## Not done

Desktop packaging, billing, brand kits, extra creation modes, programmatic 3D, and new providers were not started. Phase 6 is not "done" as a finished product. The missing piece that this run exposed is caption and pacing control inside the repair budget, and a smaller repair request.
