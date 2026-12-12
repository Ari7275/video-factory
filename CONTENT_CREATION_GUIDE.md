# Video Factory content creation guide

Technical source of truth for an external assistant that prepares a script, creative instructions, and settings for Video Factory. Describe only what this repository implements. When a behavior below changes, update this file in the same change.

This guide was checked against the creation form, generation settings, studio and footage pipelines, planning prompts, narration, graphics compiler, and Remotion render path. No model call was made while writing it.

## How to read statuses

| Status | Meaning |
| --- | --- |
| Implemented | The current product does this. |
| Unsupported | The product does not do this. A field may still exist in storage and be ignored. |
| Unverified | The code path exists, and this document did not measure the machine-specific or perceptual result. |

No creation mode is shipped behind an experimental flag. Partial paths are marked Unsupported or listed under Limitations.

## What the assistant is preparing

Video Factory is a local app. The assistant fills the **New video** form. The app then plans and renders on the user's Mac.

Two pipelines exist:

| UI card | Stored mode | Pipeline | What it makes |
| --- | --- | --- | --- |
| Footage | Footage project. There is no studio brief. | Edit an uploaded video. | Cuts, captions, grades, and graphics on top of that file. The original file stays untouched. |
| Recording | `audio` | Studio | A picture from a voice recording. |
| Document | `document` | Studio | A picture from an extracted document. |
| Words | `prompt` | Studio | A picture from typed text, optionally plus one attachment. |

A fifth studio value, `media`, exists in the schema and is labeled internally "From your files". **Unsupported** in the New video form. Do not ask the user to pick it.

The assistant does not call Video Factory's planner. That planner is a separate Codex CLI session on the user's ChatGPT sign-in, and only when the user chooses **AI planner** or edits footage with the default provider.

## Output the assistant should return

Return one package. Use the UI labels below. Omit fields that the chosen card does not show.

1. Card: Footage, Recording, Document, or Words.
2. Name.
3. Source: the script, or the file type and the text that file must contain.
4. Creative instructions, when the card has that field. Footage uses **What should change?** instead.
5. Every setting that changes that card, with the value.
6. Whether the spoken words will be kept or rewritten.
7. Limitations the user has to accept for that package.

Put facts in the source. Put taste, audience, emphasis, and constraints in the instructions. The two are sent separately.

## Creation cards

### Footage — Implemented

Upload one video. **What should change?** is the edit. Empty instructions produce a light edit that prefers fewer operations. Words such as "only", "just", "nothing else", "don't", and "keep the original" turn off every operation that was not asked for. "Only add subtitles" keeps picture, timing, and audio, and adds captions.

The footage has no Length, Voice, Planning, or Quiet background music controls. Music, captions, cuts, and the other operations are decided from the instructions, then forced by the operation switches.

### Recording — Implemented

Upload one audio file. The app transcribes it on the Mac with whisper.cpp. **Voice** is forced to the recording. The Voice, Narration engine, and Speech speed controls are hidden.

**On this computer** keeps the transcript wording and times each scene to the recording. The Length control is stored and does not change that timing. The picture runs as long as the recording. **AI planner** writes new spoken lines, then time-fits the whole recording to that new duration. Use **On this computer** when sync and wording must survive.

### Document — Implemented

Upload one PDF, Word, PowerPoint, or text file. The Script box is not shown. Extracted text is the source. Creative instructions are not part of the source.

There is no OCR. A scanned page produces a warning and no invented text. A file with no extractable text fails.

### Words — Implemented

The **Script** box is the source. It must be at least 12 characters, unless a file is attached. Creative instructions are separate.

**On this computer** reads the script as written and does not write a new one. **AI planner** treats the script as source material and writes new spoken lines.

An attached document replaces the Script box when the file yields text. The typed script is then ignored. An attached photo or video is stored and is not placed in the picture. An attached audio file is stored as a narration asset and is used as the voice only when **Voice** is **My recording**.

## Fields

Limits are enforced when the brief or project is saved. The text boxes do not show a character counter. Stay inside the limits.

| UI label | Cards | Required | Limit and values | Default | Sent as |
| --- | --- | --- | --- | --- | --- |
| Name | All | A blank name is stored as `Untitled`. | 1–120 characters. | Empty, then `Untitled`, or the file name with the extension removed. | Project name. Also the title candidate for offline studio planning. |
| The file | Footage, Recording, Document. Optional on Words. | See the card. | See File formats. | None. | Upload. |
| Script | Words | At least 12 characters, or a file instead. | 30,000 characters. | Empty. | Studio source text. Split into scenes on blank lines. |
| What should change? | Footage | Optional. | 5,000 characters. | Empty. | Footage editing instructions. |
| Length | Recording, Document, Words | The form always has one. | `30s`, `1 min`, `90s`, `3 min`, `5 min`. | `1 min` (60 seconds). | Target duration for Words, Document, and **AI planner**. A Recording planned **On this computer** keeps the recording's own length. The API also accepts an integer from 5 to 1,800. The form cannot. |
| Voice | Document, Words | The form always has one. | `Speak it`, `My recording`, `Text on screen`. | `Speak it`. | `system`, `recording`, `none`. Recording card forces the uploaded file. |
| Narration recording | Document, Words, and only when Voice is **My recording** | Required in that case. | Audio formats below. | None. | Narration asset. |
| Narration engine | Document, Words, and only when Voice is **Speak it** | The form always has one. | `Automatic`, `Chatterbox`, `Mac voice`. | `Automatic`. | `auto`, `chatterbox`, `system`. |
| Mac voice | Shown when the Mac voice will speak. | Optional. | `Match the language`, or an installed voice for the selected language. | `Match the language`. | Voice name, or null. |
| Speech speed | Same as Narration engine. | The form always has one. | `Slower` (120), `Normal` (165), `Faster` (210). | `Normal`. | Words per minute for the Mac voice. Chatterbox uses the same numbers as a tempo ratio around 165. The API accepts 80–280. The form cannot. |
| Creative instructions | Recording, Document, Words | Optional. | 4,000 characters. | Empty. | Studio instructions. |
| Planning | Recording, Document, Words | The form always has one. | `On this computer`, `AI planner`. | `On this computer`. | `local`, `provider`. |
| Intelligence | Only when Planning is **AI planner** | The form always has one then. | `Economy`, `Balanced`, `Studio Quality`. | `Balanced`. | `economy`, `balanced`, `quality`. Ignored by **On this computer**. |
| Quiet background music | Recording, Document, Words | Switch. | On or off. | On. | Music bed. |
| Who is it for? | Recording, Document, Words | Optional. | 240 characters. | Empty. | Audience. Blank is sent to the planner as not specified. On an offline title card it is the on-screen subtitle, and it is not spoken unless the script also contains it. |

Footage **What should change?** is also copied onto the project for a studio card, from Creative instructions, with a 5,000-character project limit. The planner reads the studio brief, whose instruction limit is 4,000. Keep creative instructions within 4,000.

### Fields that are stored and have no effect

| Field | Status | What happens |
| --- | --- | --- |
| Tone | Unsupported in the UI. | The form always saves an empty tone. The planner then sees "not specified". Put tone in Creative instructions. |
| Brand name and accent color | Unsupported. | The form always saves null. Planning and rendering never read it. |
| `inputKind` (`idea` or `script`) | Unsupported as a switch. | Words plus **On this computer** saves `script`. Every other card saves `idea`. No planner reads it. Wording is kept or rewritten based on Planning, as described below. |
| Studio mode `media` | Unsupported in the UI. | Do not use it. |

### Later edits

| UI | Where | Limit | Behavior |
| --- | --- | --- | --- |
| Notes | Studio project, Setup. The footage label on that screen is still **What should change?** | Project text, 5,000 characters. | Saving Notes does not change the studio brief. The next studio run still uses the original script, creative instructions, voice, and planning choice. |
| Generation settings | Project Setup, and **Default generation settings** in Setup. | Same values as the advanced section. | Saved settings are copied onto the next version. See which ones each pipeline actually uses. |
| Scenes | Studio video, after a version exists. | Title 120 characters. Spoken line 3,200 characters. | **Update the video** renders a new version on the Mac and does not call a model, not even for review. Illustrated pictures stay with their scenes. Only scenes whose spoken words changed need new narration; unchanged words reuse the voice already recorded. |
| Re-render without AI | Studio video, after a version exists. | — | A new version from the saved plan with the current renderer, a geometry check on this computer, and zero model calls. The earlier version and its files are kept. The recorded voice is reused when the spoken words are unchanged. Studio projects only. |
| Revise with natural language | Footage, Changes, after a version with a plan. | 3–3,000 characters. | A new footage version. The revision changes what it asks for and keeps the rest. Studio has this control only when the project also has a footage plan. |

Making a studio video again reuses a cached plan when the brief and source are unchanged, so an unchanged **AI planner** job does not spend another planning call. Changing Language re-reads the source and plans again. Changing Editing style, Animation intensity, Aspect ratio, or Final export does not by itself ask the planner to redraw. Text-card styling and the music mood follow the new style. Diagrams keep the look from the plan that was already made.

## Script format

Languages the product plans and narrates: Hebrew and English. **Auto** detects Hebrew when Hebrew letters outnumber Latin letters, and English otherwise. Arabic, and any other script, is handled as English. **Unsupported** as a narration language.

### Words and text files, On this computer — wording is kept

Blank lines separate scenes. Whitespace inside a scene is collapsed. The words in the scene are spoken, or shown, as written.

- One block under 280 characters becomes one title card. Those words are the spoken line. The Name is the on-screen headline.
- One block of 280 characters or more, or two or more blocks, adds a title card first. That card speaks the Name, clipped to 120 characters, and does not speak the script. Each block is then its own scene and is spoken in full. A blank name is stored as `Untitled`, and that word is spoken on the title card. Prefer an explicit Name.
- A line that starts with `-`, `*`, `•`, or `1.` / `1)` becomes an on-screen list item, up to 6 items, 100 characters each. The full block is still the spoken line.
- Two list items and the word `vs` or `מול` become a comparison card.
- A block under 240 characters that starts with `"`, `“`, or `«` becomes a quote card.
- More than 15 blocks: the first 14 stay, and the rest are merged and clipped. Spoken text on one scene clips at 3,200 characters.

Markdown headings (`#`, `##`, `###`) become card titles. The body under the heading is the spoken line. A heading alone is still a scene.

The target Length divides time across those scenes by how long the text is. Measured speech then lengthens a scene that was given too little time. The picture waits for the voice. Speech speed is the control that shortens the voice. Write a script that can be read in the chosen Length at the chosen speed. A Recording planned on this computer skips this division and follows the file.

Approximate reading speed used when the **AI planner** budgets words: English 150 words per minute, Hebrew 120. That budget ignores Speech speed. **Faster** and **Slower** change the rendered voice after the lines exist, so a fast read of a full budget finishes early and a slow read runs long. Offline planning does not trim to that budget. A 500-word script with Length `30s` becomes a long video.

### Words and documents, AI planner — wording is rewritten

The source is evidence. The planner writes new spoken lines. It is instructed to keep claims that are in the source or the creative instructions, and to leave out numbers, mechanisms, advice, dosages, and outcomes the source does not state. It can still paraphrase. It does not echo the script verbatim.

Each spoken line the model may return is at most 800 characters. The job rejects a plan with fewer than two illustrated scenes. A title card with no diagram fails the job.

Scene count the prompt asks for, before the intelligence profile tightens it:

| Length | Scenes requested |
| --- | --- |
| 45 seconds or less (`30s`) | 3–5 |
| 46–90 seconds (`1 min`, `90s`) | 4–7 |
| Longer (`3 min`, `5 min`) | 5–8 |

The model can return at most 12 scenes. Offline planning can keep at most 16.

`durationSec` in the plan is an estimate. **Speak it** replaces it with the measured line. A line that is too short cannot fill the Length control. A line that is too long makes the video longer than the Length control.

Write the source as short blocks, one claim or step each, so both planners have clean scene boundaries. For the AI planner, also stay near the word budget: about 150 English words, or 120 Hebrew words, per minute of Length.

### Text on screen

No voice is synthesized. Scene length is the planned duration. Captions and the card still show the words. Offline captions are spread by word length. This mode is the fallback when the Mac has no speech synthesizer.

### My recording, and the Recording card

The Recording card transcribes first. Segment times drive offline scene lengths, so the picture stays with the voice.

On Document or Words, **My recording** does not transcribe that file. The script or document supplies the words. The recording is time-stretched or padded to the planned duration. Captions follow the script, not the recording. Use this only when the recording already matches that script and is close to the Length.

### Footage original script

**Original script (optional)** is a spelling reference for the transcript. Limit 30,000 characters. Timing stays on the audio. The transcript is not replaced by the script. Extra words the speaker said are kept. This field is on the Footage advanced section. It is hidden for Recording, Document, and Words.

### Document extraction — Implemented

| File | How it becomes scenes |
| --- | --- |
| `.txt` | Blank lines split paragraphs. Each paragraph is capped at 20,000 characters. |
| `.md`, `.markdown` | `#` to `###` headings start a section. The heading is the card title. |
| `.docx` | Heading paragraphs start a section. |
| `.pptx` | One section per slide that has text. A short first line can become the heading. |
| `.pdf` | One section per page that has a text layer. A short first line can become the heading. |

Caps: text files 2 MB; PDF 80 MB and the first 80 pages; Office zip 20 MB. At most 200 sections are kept. Pages past the PDF cap are reported and omitted.

## Creative instructions

Optional. Maximum 4,000 characters. They are direction. They are not a second script.

The AI planner follows them when they do not add facts the source lacks. Offline planning stores them and does not ask a model to follow them. The product says so in the form: offline planning keeps the written words and uses text cards.

For footage, this text is **What should change?** and it is the whole request. It can be up to 5,000 characters.

Useful contents:

- Who it is for, if **Who is it for?** is also filled, keep the two identical.
- What to emphasize, and what to leave out.
- Visual ask: diagrams of relationships, one idea per scene, labels kept out of the caption band. The planner and repair prompts receive the exact band for the video's aspect ratio and style (for example, in 9:16 the caption plate sits roughly between 64% and 80% of the height, above the platform UI band).
- Tone. There is no tone field.
- A named graphic look, when the AI planner is on: `editorial`, `scientific`, `cinematic`, `infographic`, `minimal`, `product`, or `playful`.

The Length control is the number the planner uses for duration and word budget. Do not write a different duration in the instructions.

A count written into footage instructions, such as "nine diagrams", raises the graphics budget up to the safety ceiling of 24, except when Animation density is **Custom**, which is a hard maximum.

## Settings

New projects start from **Default generation settings** in Setup. A fresh install uses the defaults in this table. If the operator changed those defaults, the form opens with the changed values.

The advanced disclosure is labeled **Picture, language, and advanced options**.

### Language, picture, and motion

| UI label | Values | Default | Footage | Studio (Recording, Document, Words) |
| --- | --- | --- | --- | --- |
| Language | `Auto`, `עברית`, `English` | `Auto` | Overlay language. Speech in the file wins when any was recognized. `Auto` with no speech becomes English. | `עברית` or `English` forces the language. `Auto` detects it. Also sent to Whisper for a Recording. |
| Aspect ratio | `Original`, `9:16`, `4:5`, `1:1`, `16:9` | `Original` on Footage. Choosing another card switches `Original` to `16:9`. | `Original` keeps the source shape, scaled so the short side is 1080 before the 720p scale. Another ratio letterboxes over a blurred fill unless **Reframe / crop** is on, which crops. | `Original` is rendered as `16:9`. The other four ratios are real output shapes. |
| Editing style | See the style table. | `Educational` | Fonts, caption density, pause tightening, vignette, and letterbox. | Text-card styling and the music-bed mood. Suggests a diagram look to the AI planner. That suggestion is not clamped after the model answers. |
| Animation intensity | `Subtle`, `Balanced`, `Bold` | `Balanced` | How often overlays and zooms are requested, and how strong motion is. | Scales text-card and caption motion. Diagram keyframes ignore it. |
| Animation density | `Auto`, `Minimal`, `Rich`, `Custom` | `Auto` | Caps custom diagrams. `Auto` lets the edit choose, ceiling 24. `Minimal` is about one per 45 seconds. `Rich` is about one per 8 seconds. `Custom` uses **Maximum animations**. | Saved on the project. Studio planning ignores it. Studio scene count follows Length and Intelligence. |
| Maximum animations | Integer 0–24, shown only for `Custom`. | The box shows 8 when empty. | Hard cap in Custom mode. | Ignored. |
| Final export | `1080p`, `720p` | `1080p` | Render scale. `720p` is two thirds of the 1080-class frame. | Same. |
| Limit output duration | Off, or 5–600 seconds in steps of 5. | Off. Turning it on starts at 60. | Applied only when cuts run. The schema allows up to 3,600. The slider stops at 600. | Saved. Studio uses **Length** instead and ignores this switch. |
| Editing operations | Each is `Auto`, `On`, or `Off`. | All `Auto`. | `Auto` follows the instructions. `On` and `Off` override the planner. Operations that need speech or audio are skipped when the file has none. | Studio reads only **Captions**: `Off` burns in no captions (the SRT sidecar is still written). The other studio operations are not read; studio always builds motion and transitions. Music follows **Quiet background music**. Offline studio also applies the style's vignette treatment. |
| Original script (optional) | Free text. | Empty. | Spelling reference. Footage only. | Hidden. |

Output frames at 1080p:

| Aspect | Pixels |
| --- | --- |
| 16:9 | 1920×1080 |
| 9:16 | 1080×1920 |
| 1:1 | 1080×1080 |
| 4:5 | 1080×1350 |
| Footage Original | Short side 1080, source shape, even dimensions. |

`720p` multiplies that frame by 2/3.

### Editing styles — Implemented

| UI label | What the footage edit does | Studio music mood | Look suggested to the AI planner |
| --- | --- | --- | --- |
| Educational | Clear key-point cards, bold captions, keyword pop. Pauses longer than 0.45s can be tightened when silence removal is on. | Focused | `scientific` |
| Cinematic | Warm film look in the preset, slower captions, vignette, letterbox on a wide frame. Pauses longer than 0.7s. | Calm | `cinematic` |
| Minimal | Restrained type and motion. Pauses longer than 0.55s. | Calm | `minimal` |
| Energetic | Fast pacing, punch zooms, large uppercase boxed captions. Pauses longer than 0.3s. | Energetic | `infographic` |

Studio illustrated videos turn off the preset vignette and letterbox. The diagram's own look supplies the surface. Cinematic letterbox applies to offline text cards on a wide frame.

### Editing operations — Implemented for Footage

| UI label | What On adds | Removed when Off, or when Auto and the instructions do not ask |
| --- | --- | --- |
| Transcription | Speech-to-text for captions and speech-aware edits. | Captions cannot be built from speech. |
| Captions | Burned-in word-by-word subtitles, plus an SRT. | No burned-in captions. |
| Silence removal | Tighten long pauses, using the style's pause threshold. | Pauses stay. |
| Cuts | Remove or reorder. Off keeps the original timeline. | No removal. The duration limit does nothing. |
| Reframe / crop | Crop to fill a different aspect. | A different aspect letterboxes. |
| Zooms | Punch-ins and slow push-ins. | No zooms. |
| Animations | Motion-graphics text scenes and a progress bar. | Those overlays are stripped. |
| Illustrations | Animated icons and illustrative graphics. | Icons are stripped. |
| Transitions | Cut transitions and fade in or out. Styles the planner may use: `none`, `fade`, `dipToBlack`, `flash`, `whip`. | No transition. |
| Color adjustments | Grade, vignette, and letterbox looks. Grades: `warm`, `cool`, `contrast`, `film`, `vivid`, `mono`. | No grade. |
| Music | Background bed. Moods: `calm`, `uplifting`, `focused`, `energetic`. | No music. |
| Sound effects | Whoosh, pop, click, ding, or riser, synthesized on the Mac. | No effects. |
| Audio processing | High-pass, noise reduction, and loudness normalization. Off leaves the track untouched. | The track is not processed. |
| Playback speed | Speed a kept segment from 0.25× to 4×. | Original pace. |
| Layouts | Split screen or picture-in-picture. | A single full frame. |

Studio sound effects can be written into the plan by the AI planner. **Unsupported** in the studio soundtrack: the studio mix is voice and, when enabled, the music bed. It does not synthesize those effects. Footage does.

### Setup settings that change a job

These are app-wide, not per video. Defaults are what a fresh install uses.

| UI label | Default | Effect |
| --- | --- | --- |
| Provider | `Codex CLI (default)` | Plans and reviews. `Manual JSON import` does not call a model. Footage can continue by pasting a plan. A studio **AI planner** job stops on that provider. Assume **Codex CLI (default)** when preparing a package. |
| Reasoning effort | `Medium` | `Low (fastest)`, `Medium`, `High (slowest)`. Changes the Codex call, not the form schema. |
| Timeout (seconds) | 420 | 30–1,800. A stalled planner fails at this limit. |
| AI quality review | On | Footage and studio AI jobs can spend a call on still frames. Off skips that call. |
| Automatic repair | On | At most one localized repair after review. Off leaves findings in place. |
| Send source frames | On | Footage planning can see a contact sheet. Studio planning does not send one. |
| Send preview frames | On | Review can see rendered stills. Off means the review is not a visual review. |
| Whisper model | `large-v3-turbo (1.6 GB)` | Also `large-v3 (3.1 GB)`, `medium (1.5 GB)`, `small (466 MB)`, `base (142 MB)`. The form recommends large-v3-turbo for Hebrew. Used for footage transcription, Recording transcription, and caption alignment of **Speak it**. |
| Max upload size (MB) | 2048 | 10–10,000. The file picker rejects anything larger. |
| Max AI calls per job | 4 | 1–8. Shared by planning, review, repair, verification, and retries. |
| Max repair passes | 1 | 0–2. Studio applies at most one repair call even when this is 2. |
| Low-quota warning (%) | 20 | Warning only. |
| Pause below remaining (%) | Empty, which means do not pause. | Can refuse a new AI call when the account window is low. |

## File formats — Implemented

The extension decides. The short drop-zone sentence omits some extensions the picker accepts.

| Card | Drop-zone sentence | Extensions the picker and the API accept |
| --- | --- | --- |
| Footage | MP4, MOV, WebM, or MKV | `.mp4`, `.mov`, `.m4v`, `.webm`, `.mkv` |
| Recording | WAV, MP3, M4A, or AAC | `.wav`, `.mp3`, `.m4a`, `.aac`, `.flac` |
| Narration recording | WAV, MP3, M4A, or AAC | `.wav`, `.mp3`, `.m4a`, `.aac`, `.flac` |
| Document | PDF, Word, PowerPoint, or text | `.pdf`, `.txt`, `.md`, `.markdown`, `.docx`, `.pptx` |
| Words attachment | A document, if you have one | All of the studio list below. |

Studio upload list: `.pdf`, `.txt`, `.md`, `.markdown`, `.docx`, `.pptx`, `.wav`, `.mp3`, `.m4a`, `.aac`, `.flac`, `.mp4`, `.mov`, `.m4v`, `.webm`, `.mkv`, `.png`, `.jpg`, `.jpeg`, `.webp`.

A studio project holds at most 24 files. Audio must contain an audio stream. Video must contain a video stream.

Photos (`.png`, `.jpg`, `.jpeg`, `.webp`), extra video, logo, and effect roles are stored. **Unsupported** in the picture: the ingest step reports that this version does not place them. A music-role file is **Implemented** as the studio bed if one has been uploaded. The New video form never uploads a music-role file. With the switch on, and no such file, the bed is synthesized on the Mac.

Footage music uses a file in the local music folder for that mood when the operator has added one, and otherwise synthesizes a bed. **Unverified** here: this repository does not ship those music files, so a given Mac may have none.

## Narration — Implemented

All speech stays on the Mac. There is no cloud text-to-speech fallback. A missing engine stops the job or switches only in the cases below.

| Engine | When it is used | Language |
| --- | --- | --- |
| Chatterbox Multilingual V3 | **Automatic** when the local install exists and the spoken language is English. Also when the user picks **Chatterbox** and the language is English. | English. The built-in voice. The user cannot pick a Chatterbox voice. A reference clip is not sent. |
| Mac voice (`say`) | Hebrew, always, including when Chatterbox is installed and selected. **Automatic** when Chatterbox is not installed. **Mac voice** on every language. | Hebrew and English, from installed system voices. |

**Chatterbox** with no install: the job stops. It does not switch to the Mac voice and it does not call a speech service. **Automatic** with no install uses the Mac voice.

Hebrew on Chatterbox is **Unsupported**. The product routes Hebrew to the Mac voice because Chatterbox did not pronounce Hebrew intelligibly on this computer. That listening test was not repeated for this guide (**Unverified** as a new measurement; the routing is Implemented).

Mac voice choice:

- Hebrew: the selected Hebrew voice, or the first installed Hebrew voice. The error text names Carmit as the voice to download. **Unverified** whether a given Mac already has it.
- English: the selected English voice, otherwise the first installed of Eddy (English (US)), Samantha, Alex, Daniel, otherwise any non-novelty English voice.
- A voice that does not match the spoken language fails the job.
- Novelty English voices are excluded from automatic choice: Bad News, Bahh, Bells, Boing, Bubbles, Cellos, Wobble, Zarvox, Trinoids, Whisper, Organ, Superstar.

Speech speed 120, 165, and 210 are about 0.73×, 1×, and 1.27×. The tempo stays between 0.5× and 2×.

The first Chatterbox narration downloads weights into the local Hugging Face cache. Later runs stay offline. Peak memory can be several gigabytes. Outputs are watermarked with Perth. The app's license note says the weight file's MIT field does not by itself settle commercial use of those weights. The Mac voices are Apple system voices.

Caption alignment for **Speak it** re-transcribes the finished voice with Whisper when that model is installed. Enough matches produce captions timed to the words. Otherwise captions are spread across the measured line by word length. A Recording uses the transcript timestamps.

Preview buttons **Play Hebrew** and **Play English** speak a fixed sample. They do not speak the user's script. The preview text limit elsewhere in the API is 240 characters.

## Graphics and animation

The renderer draws a fixed vocabulary. It does not run generated code, load an image URL, or invent a new component.

### Footage overlays — Implemented

Used for titles and cards: `hookTitle`, `keyPoint`, `bulletList`, `stat`, `quote`, `chapter`, `lowerThird`, `keyword`, `callToAction`, `illustration`.

Icons, when used, must be one of: lightbulb, check, x, star, heart, rocket, target, clock, calendar, book, brain, chart, trendingUp, trendingDown, money, users, user, mapPin, camera, music, mic, play, sparkles, flame, zap, shield, lock, globe, sun, moon, cloud, leaf, coffee, dumbbell, home, car, plane, phone, laptop, code, message, alert, question, thumbsUp, gift, trophy, search, settings, mountain, utensils.

### Diagrams — Implemented

Both planners can ask for nodes of kind: `group`, `text`, `rect`, `ellipse`, `line`, `arrow`, `path`, `icon`, `chart`, `math`, `particles`, `object`, `ring`, `label`, `connector`, `follower`, `plot`, `flow`, `compare`, `axes`.

Procedural silhouettes: `train`, `car`, `person`, `building`, `planet`, `star`, `laptop`, `screen`, `clock`, `flask`, `mirror`, `lamp`, `box`. They are generic shapes. The planner is told to use one only when that object is the subject, and otherwise to draw the relationship with shapes, arrows, paths, flows, plots, labels, and connectors.

`math` is a small notation: `sqrt(...)`, `a/b` as a fraction, a few Greek names, and `^` / `_`. It is not LaTeX. **Unsupported**: full equations beyond that notation.

Studio AI graphics are full-frame and use a solid background. Transparent graphics are coerced to solid. Footage graphics may be `transparent` (footage stays visible), `dim`, or `solid`.

Each diagram may contain up to 24 nodes (32 accepted; compiled diagrams may hold up to 80 drawn elements). Footage allows up to 24 diagrams. The studio model returns at most 12 scenes, one graphic each. Labels should stay out of the caption band given in the prompt. One malformed node is dropped on its own; it no longer drops the whole picture.

Drawing rules that changed in Phase 7 (all implemented):

- Gradient fills (`linear(...)`, `radial(...)`) render on objects, paths, icons, and charts. Earlier they could turn an object solid black.
- An `ellipse` or `ring` whose width and height fractions are within about 15% is drawn as a circle, also in portrait. Connectors attach to the drawn circle. Objects keep their own proportions instead of stretching.
- `fill: null` with a stroke draws an outline only. With neither fill nor stroke, the old accent fill is kept.
- Shadows follow the shape. There are no dark rectangles behind round shapes.
- Curves render smoothly. Arrowheads appear only as the line reaches them.
- Path `sw` uses the same unit as other elements (a fraction of the frame's short side). Older plans can show thinner path lines than before.
- The default `planet` is a plain shaded globe with no ring.
- Fills and strokes are limited to colours and the two gradient forms; anything else, such as `url(...)`, falls back to a default colour.

Looks the renderer knows: `editorial`, `scientific`, `cinematic`, `infographic`, `minimal`, `product`, `playful`. One look per video is what the prompt asks for.

Offline studio does not draw these diagrams. It draws text cards: title, key point, bullet list, quote, or lower-third. A progress bar is included. Captions are included. The user cannot turn those off with the operation switches.

After an illustrated studio plan exists, scene text can be edited and re-rendered without a new model call. The pictures stay.

### Motion the assistant can expect

| Pipeline | Motion |
| --- | --- |
| Footage | Overlays animate. Intensity changes how many are requested and how strong zooms are. Subtle is about one overlay per 15–20 seconds. Balanced, one per 10–12 seconds. Bold, one per 6–8 seconds. |
| Studio text cards | The same overlay motion, scaled by Animation intensity. |
| Studio diagrams | Keyframed opacity, position, size, rotation, scale, draw-on, and motion along a path. Intensity does not rescale those keys. Transitions between illustrated scenes are fades. The contract also accepts camera, environment, character, narration-cue, and motion-preset fields, but this version does not draw environments or characters yet and the planner is not told about them. Do not ask for them. |

Sound-effect kinds, footage only in the finished audio: `whoosh`, `pop`, `click`, `ding`, `riser`.

## Rendering — Implemented

| Property | Value |
| --- | --- |
| Engine | Remotion, declarative timeline. |
| Frame rate | 30. Other frame rates are **Unsupported**. |
| Codec | H.264, `yuv420p`, AAC. CRF 18 and preset `medium` for the final file. |
| Alpha, ProRes, 4K, 24 fps, 60 fps | **Unsupported**. |
| Studio picture | Generated frames. There is no source footage underneath. |
| Studio audio | Voice, then a quiet bed at about 12 percent when music is on, ducked under the voice, with a short fade. **Text on screen** can still have the bed, or silence when the switch is off. |
| Deliverable | `final.mp4`. A 720-short-side `preview.mp4` is also made when the final short side is above 720. An SRT is written when captions exist. |
| Duration check | The file may differ from the timeline by up to 0.75 seconds and still pass. |
| Where it runs | The user's Mac. The API listens on `127.0.0.1`. |

Studio review stills are at least 720 pixels on the short side, up to 12 frames across two or three images, picked where problems are likely: at the times of issues found by the geometry check, near the end of each scene, mid-scene, and early in a scene. The review prompt says they do not prove animation smoothness or audio sync. A repair that only rewrites caption words is rejected, because studio captions follow the scene script.

### Captions and layout — Implemented

- One measured caption system serves studio and footage. Pages are at most two balanced lines, measured with the real Heebo and Rubik widths, Hebrew and mixed Hebrew/English included. A single over-long word is scaled down, never clipped.
- Studio caption pages never span two scenes, and follow the editing style's density.
- Landscape and square captions are about 5% of the frame height. Portrait captions sit above the bottom platform UI band.
- Before rendering, every studio video goes through a geometry check on this computer. It samples every third frame of every scene, including moving elements. When a caption would cover important picture content, it tries in order: a raised or top caption position for that page, moving the whole affected group (a label moves with its object), scaling the scene into the safe area, and reflowing text. Labels are never moved away from what they describe. Whatever cannot be fixed is passed to the review as a precise issue.
- The check also reports low text contrast, text that leaves the frame, overlapping text, elements that are visible only briefly, and blank stretches.

## AI intelligence and call budgets — Implemented

The planner is Codex CLI, using the user's ChatGPT sign-in. The app does not require an API key. Paid API-key auth is refused unless **Allow API-key authentication** is on. That switch does not buy credits.

**On this computer** makes zero model calls. It does not rewrite the script and it does not draw original diagrams.

**AI planner** and footage planning share **Max AI calls per job**. The studio profile can only lower that cap.

| UI label | Calls | Review and repair | What the planner is told to draw |
| --- | --- | --- | --- |
| Economy | 1 | No. The profile skips them even when review is on in Setup. | One plan. At most 4 illustrated scenes. |
| Balanced | 4, or the app cap when that is lower. | Yes, when Setup has review and repair on: plan, review, one repair if needed, one verification. | Illustrated scenes for the ideas that need a picture, typically 4–6. |
| Studio Quality | Same 4-call ceiling as Balanced. | Same call pattern as Balanced. | A distinct illustrated scene per idea the source supports, up to 8. Denser pictures, not more calls. |

A failed attempt counts. The studio plan may retry once after invalid JSON, and each try takes a call. Economy has no second call, so one invalid plan can end the job. With the default cap of 4, a plan retry still leaves a review call. It can consume the call that would have verified a repair.

Footage jobs use the app cap directly and do not use Economy / Balanced / Studio Quality. A normal footage job is one plan, one review, and one repair, plus retries, inside that cap.

Review and repair rules (Phase 7, implemented):

- **Retry** continues the same job budget. It does not grant a fresh set of calls.
- A call is refused before it starts when its prompt is too large (about 80,000 estimated input tokens), and a job stops spending once its reported input passes about 400,000 tokens.
- The model must answer from the prompt only. If it tries to run a command, read a file, or browse, the call is stopped at once and counted as one failed attempt. This is what made earlier repair calls cost 250,000–460,000 input tokens.
- A repair sees a compact summary of only the scenes and elements its findings name. It never sees cut-off JSON.
- Timing findings are reported but not repaired; studio scene timing follows the narration.
- A finding is dropped only when its own element was moved and a geometry re-check passes.
- Verification re-renders each finding at its own moment and records a result per finding. If the repair is not confirmed or makes something worse, the pre-repair picture ships and the status says the repair was rolled back.
- A refused or failed review call no longer fails the render; the video ships labelled as not reviewed.
- **Update the video** and **Re-render without AI** make zero model calls.

Account quota is separate from the call count. **Pause below remaining (%)** can stop a call before it starts. Re-rendering an unchanged cached stage does not call the model.

## Verbatim or rewritten

| Path | Spoken words |
| --- | --- |
| Words or Document, **On this computer** | Kept. Whitespace is collapsed. A title card may speak the title in front of the body. Clipping applies only past the limits above. |
| Words or Document, **AI planner** | Rewritten into short spoken lines. Facts are supposed to stay inside the source and the instructions. Wording is new. |
| Recording, **On this computer** | Kept as transcribed, including recognition errors. Scene timing follows the recording. |
| Recording, **AI planner** | Rewritten. The recording is then time-fitted to the new duration, so sync with the original performance is not preserved. |
| **Text on screen** | The same keep-or-rewrite rule as the Planning choice. Nothing is spoken. |
| Footage | The audio is the file. The original script only corrects spelling. Instructions do not replace the soundtrack. |
| Scenes, **Update the video** | The edited lines are what the next render speaks. No model call. |

Creative instructions never become the soundtrack by themselves. On an AI plan they can add a claim, because the planner is allowed to use them as facts. Keep claims in the source.

## Recommendations

1. Choose the pipeline from the asset. Filmed material is Footage. A voice memo whose words and timing should survive is Recording plus **On this computer**. A paper or slide deck is Document. A script the user just wrote is Words.
2. For diagrams, choose **AI planner** and write the source as claims, not as camera directions. Ask for diagrams of relationships. A package that needs both verbatim narration and original diagrams is two steps: plan with the AI, then correct the scene lines and **Update the video**. Offline planning cannot draw those diagrams.
3. Match the script length to **Length** for Words and Document. English, about 150 words per minute. Hebrew, about 120. The planner uses that rate even when Speech speed is **Faster** or **Slower**. One idea per blank-line block. Keep each AI spoken line well under 800 characters. A Recording planned on this computer should be left at its real duration. The Length control does not trim it.
4. Put numbers, dosages, and limits in the source if they must be spoken. Put "do not add claims the source does not make" in Creative instructions when the source is careful.
5. Set Language to `עברית` or `English` when the script is clearly one of those. Use `Auto` for a single-language source whose script the detector can see.
6. Hebrew narration is the Mac voice. Do not promise a Chatterbox Hebrew performance. English **Automatic** uses Chatterbox when it is installed.
7. Use **Economy** for a short, simple diagram pass when a review still is unnecessary. Use **Balanced** for a normal lesson. Use **Studio Quality** when the source has more distinct ideas and the same four-call ceiling is acceptable. Do not describe Studio Quality as a higher call budget.
8. Leave the caption band clear in every graphic. Studio captions follow the **Captions** operation switch; `Off` removes burned-in captions.
9. For Footage, write a narrow instruction when the user wants a narrow edit. "Only add subtitles" is implemented. A broad adjective such as "make it engaging" allows a broad edit.
10. Prefer 16:9 or 9:16 explicitly for studio. **Original** on a studio card becomes 16:9.
11. Turn **Quiet background music** off when the recording or the voice must be the only sound.
12. For a document, use real text. Do not send a scan. One heading per idea in Markdown, Word, or slides gives cleaner offline cards.
13. Stay inside 4,000 characters of creative instructions and 30,000 of script. The form will fail on save past those limits.

## Limitations assistants must not paper over

- No OCR, no cloud speech, no voice cloning, no uploaded photos or footage inside a studio picture, no logo bug, no brand kit.
- No language other than Hebrew and English for planning and narration.
- Offline planning ignores creative instructions when it builds the storyboard.
- The AI planner paraphrases. It is not a teleprompter.
- Studio operation switches other than **Captions**, animation density, the duration-limit switch, and the original-script box do not change the studio render.
- Studio **Original** aspect is 16:9.
- Notes on a finished studio project do not replace the brief.
- Economy is a single call. A retry can exhaust it.
- Review stills do not certify lip sync, caption sync, or motion smoothness.
- The geometry check estimates text with font tables (kerning ignored, about ±2%), and moves groups only vertically. Low-contrast text is reported, not recoloured.
- Chatterbox Hebrew is not used. Weight licensing for commercial Chatterbox output is not settled by the MIT field alone.
- The music bed is a simple synthesized pad unless the operator has added footage music files or uploaded a studio music asset outside the form.
- Sound effects in a studio plan are not in the finished mix.
- `math` is not a typesetting system. Objects are silhouettes, not product photography.
- The renderer is 30 fps H.264, up to 1080p.
- A scanned PDF, an empty recording, a missing Whisper model, a missing Hebrew voice, or a missing Chatterbox install when Chatterbox was explicitly chosen fails the job with an actionable error. Do not promise a result in those cases.

## Unverified on a specific Mac

- Which system voices are installed.
- Whether Chatterbox is installed, and how the first English narration sounds.
- Whether the operator added files under the local music folders.
- Perceptual quality of the synthesized bed.

The selection rules in this guide are what the code will do with whatever is installed.

## Examples

Each example is a full form. Text after **Source** is what the user puts in the Script box or in the file. Creative instructions stay separate.

### Educational video

Diagrams of a real mechanism, spoken in English, about one minute. The AI planner will rewrite the lines. The source keeps the claims.

```
Card: Words
Name: How a muscle contracts
Script:
A skeletal muscle fiber shortens when a nerve signal reaches it.
The signal causes a store inside the fiber to release calcium.
Calcium uncovers sites on the thin filaments.
Heads on the thick filaments bind those sites and pull.
The filaments slide past each other. The fiber shortens. The muscle pulls.
This clip does not say how strong one pull is, or how long one signal lasts.
When the nerve signal stops, pumps move the calcium back into storage.
The binding sites are covered again. The filaments slide back. The fiber relaxes.
The order is signal, calcium, slide, pull, then release.
This is a teaching model of that sequence.
It does not name a disease, a drug, a dose, or a treatment.

Creative instructions:
Teach a first-year student. One mechanism per scene. Draw the signal, the calcium step, and the sliding filaments as a simple flow. Labels stay above the caption band. Do not add diseases, doses, or treatment claims. Tone is calm and concrete. Use the scientific look.

Who is it for?: First-year physiology students
Length: 1 min
Voice: Speak it
Narration engine: Automatic
Mac voice: Match the language
Speech speed: Normal
Planning: AI planner
Intelligence: Balanced
Quiet background music: On

Language: English
Aspect ratio: 16:9
Editing style: Educational
Animation intensity: Balanced
Final export: 1080p
```

The one-minute budget is about 150 English words, across 4–7 scenes, two or more of them real diagrams. This source is about 120 words and is the whole claim set. The planner may expand the wording slightly and must not add steps. Offline planning would read the blocks as written, speak the Name on a title card first, and show text cards.

Hebrew variant: put the same claims in Hebrew, set Language to `עברית`, and leave the engine on Automatic. The Mac voice speaks Hebrew.

### Cinematic story

A short fictional story. The script is the only plot. The planner may paraphrase and must not add a twist that is not written.

```
Card: Words
Name: The last lamp
Script:
Mara keeps the harbor lamp lit through fog season.
Ships find the channel by that single flame.
One night she checks the reservoir and finds the oil low.
She measures what is left and divides it into three equal watches.
The first watch is hers. She trims the wick, sits by the glass, and stays.
The second watch belongs to her brother. She leaves the lamp in his care and sleeps below.
Before dawn she climbs back. The flame is smaller, and the channel is still marked.
She pours the last third as the first boat answers the light.
She does not signal for help. The oil is gone, and the boat is already in the channel.
Fog season will ask the same work of her again tomorrow.

Creative instructions:
Tell it as a quiet night story. Few words on screen, one action per scene. Keep the three watches in order. Do not add a rescue, a storm, a death, or a moral that the source does not state. Use the cinematic look. Leave the lower frame clear for captions.

Who is it for?: General audience
Length: 1 min
Voice: Speak it
Narration engine: Mac voice
Mac voice: Match the language
Speech speed: Normal
Planning: AI planner
Intelligence: Studio Quality
Quiet background music: On

Language: English
Aspect ratio: 16:9
Editing style: Cinematic
Animation intensity: Subtle
Final export: 1080p
```

Studio Quality still has four calls. The one-minute budget is about 150 English words and 4–7 scenes. This source is about 130 words, near that budget, so the planner should not need new events. **Normal** keeps the word budget and the Mac voice on the same pace. **Slower** would make this read run long. Do not promise photographed fog, a real boat, or a face. The person silhouette is available only as a generic shape.

To keep this prose verbatim, switch Planning to **On this computer**. The result is text cards. The Name is spoken on a title card, then each paragraph, with no original illustration.

### Commercial

Thirty seconds. Every claim is in the script. The picture is graphic, not a filmed spot.

```
Card: Words
Name: Northline commuter mug
Script:
The Northline mug is a commuter cup with a locking lid.
In our kitchen test, coffee stayed hot for two hours.
The lid locks closed.
The base fits a standard car cup holder.
The body is stainless steel.
It holds 12 ounces.
One hand opens the lid.
It comes in stone and green.
The price is $28.
Those are the only product facts in this spot.

Creative instructions:
A 30-second product spot. Three beats: the two-hour heat test, the locking lid and cup holder, then price and the two colors. Use the product look. Large type. No lifestyle scene, no customer quote, and no claim that is not in the script. Do not say all-day heat, medical benefits, shipping speed, or a discount.

Who is it for?: Online shoppers
Length: 30s
Voice: Speak it
Narration engine: Automatic
Speech speed: Normal
Planning: AI planner
Intelligence: Economy
Quiet background music: Off

Language: English
Aspect ratio: 1:1
Editing style: Energetic
Animation intensity: Bold
Final export: 1080p
```

Economy is one planning call and no review. The 30-second budget is about 75 English words and 3–5 scenes. This source is about 65 words, a little under that budget, so the planner may restate these facts and must not add any. **Normal** matches the budget's pace. **Automatic** uses Chatterbox for this English spot when Chatterbox is installed, and the Mac voice when it is not. A filmed mug, a logo upload, and a pack shot are **Unsupported**. If the spoken lines must be exactly these sentences, plan with the AI and then replace the scene lines in **Scenes** before **Update the video**.

### Document-based video

The file is the source. The Script box does not appear. Instructions tell the planner how to teach, and they do not smuggle new facts.

```
Card: Document
Name: Library hold request
File: library-holds.md
File contents:
# What a hold does
A hold asks the library to set a book aside when it is returned.
# How long it lasts
A hold stays active for seven days after the library notifies you.
# If you miss the week
The hold expires. The book goes to the next person. You can place a new hold.

Creative instructions:
Explain this to a new public-library member in plain language. One policy per scene. Use a three-step flow for place, wait, pick up. Keep the seven-day limit in the spoken words. Do not add fees, renewal rules, or branches that the document does not state. Diagrams, not title cards.

Who is it for?: New library members
Length: 1 min
Voice: Speak it
Narration engine: Automatic
Speech speed: Normal
Planning: AI planner
Intelligence: Balanced
Quiet background music: On

Language: English
Aspect ratio: 16:9
Editing style: Educational
Animation intensity: Balanced
Final export: 1080p
```

This document is shorter than the one-minute budget of about 150 words. The planner may restate these three rules and must not add fees, renewals, or branches. The same file with Planning **On this computer** is read aloud by heading and body, as text cards, and the creative instructions do not change the pictures.

A PDF of those same headings works when the PDF has a text layer. A phone photo of the policy is **Unsupported**. Use **My recording** only when the user already narrated this text and the take is about one minute; otherwise the recording is stretched to the plan and is not transcribed.
