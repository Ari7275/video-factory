# Baseline assessment: physiology-en (project 183d2d3f-d4d9-4a84-baaf-3f963f2cee27)

Read-only investigation. No repo or workspace files were modified. No AI provider was called.

## 0. Inputs and evidence

- Final MP4: `/Users/arivainer/Downloads/physiology-en-test-v1-final.mp4` (byte-identical to `stages/studio_render/1b3c30bca07e49ac/final.mp4`, verified with `cmp`). 1080x1920, 30 fps, 139.63 s.
- Frames (all under `/private/tmp/claude-501/-Users-arivainer-Projects-video-factory/6906a5f2-9942-4153-a8ae-7536f2898701/scratchpad/baseline/physiology-en/`):
  - `overview/o_001.png … o_140.png`: 1 fps, 540 px wide (o_NNN is about t = NNN-1 s).
  - `overview/sheet_01.png … sheet_07.png`: 1 fps contact sheets, 20 frames each (sheet_01 = 0–19 s, sheet_02 = 20–39 s, … sheet_07 = 120–139 s).
  - `full/f_<t>.png`: full-size frames at 15, 29, 31, 33, 36, 43, 47, 50, 54, 57, 64, 68, 71, 74, 78, 92, 127, 134, 136, 138.
  - `micro/s4_contraction_66-73.png` (4 fps), `micro/s3_pulse_39-46.png` (4 fps), `micro/s7_128-135.png` (4 fps), `micro/transition_s1s2_18.5-20.5.png` (8 fps).
  - `crops/f64_caption_bottom.png`.
- Plan, timeline and review: `stages/studio_plan/91d14fa53f7f7578/studio-plan.json` (pre-repair), `stages/studio_review/86414045386b805a/{review.json,stage.json,studio-plan.json,timeline.json,review-sheet.jpg,verify-sheet.jpg,frame-0*.png,verify-0*.png}`, `stages/studio_render/1b3c30bca07e49ac/{studio-plan.json,timeline.json,captions.srt,validation-report.json}`, `stages/studio_narrate/c3a6873504edd8c5/beats.json`.
- DB (read-only): 3 AI invocations for this project. studio_plan (Codex, medium, 252 s, 21.5k in / 12.4k out), studio_review (39 s, 23.6k in / 1.7k out), and the repair verification (16 s, 19.4k in / 590 out). There was no repair-patch call. Every stage succeeded on its first attempt, with no cache hits.

## 1. Settings and context

- The version settings say `language: "en"`, aspect 9:16, style `educational`. The brief instructions say "The entire video must be in Hebrew" and "90–120 seconds". `targetDurationSec` is 180. The plan used English (`language: "en"`) and planned scene durations of 26+28+29+27+25+28+29 = 192 s. Narration (Chatterbox, then fitted) came out to 139.63 s.
- Operations: animations, illustrations, transitions, captions, music. Captions were on (`timeline.captions.enabled = true`, 93 pages). A progress bar is shown at the top: a yellow bar, about 8 px high.
- Graphic keyframes use normalized scene time (0..1), so they were stretched to the actual narrated scene durations, not the planned ones.

### Scene → time window → graphic

| Scene | Window (s) | Graphic label | Main elements |
|---|---|---|---|
| s1 | 0.00–19.40 | Sensing change and responding | title, skin (path), touch (arrow path), scan (ring), response (path), link1/link2 (arrows), l1 "Change", l2 "Sensing and control", l3 "Balancing response", term "Homeostasis" |
| s2 | 19.40–38.17 | Skin cross-section and pressure receptor | epi (path), derm (rect), sub (rect), vessel, nerve, receptor (ellipse), pressure (arrow path), l1 Epidermis, l2 Dermis, l3 Subcutaneous tissue, l4 Sensory receptor (linked label) |
| s3 | 38.17–59.37 | A sensory signal and two possible experiences | receptor, nerve (path), pulse (follows nerve), center (rect) + ct "Brain and spinal cord", context + contextlink, sense "Sensory signal", calm/alert rects + text, branch1/branch2 arrows |
| s4 | 59.40–78.13 | Motor signal, shortening, and force transfer | signal (ECG-like path), sigtext, fiber (rect), ca1/ca2, cat "Calcium released", actl/actr (Z-line paths with x tracks), myo, fil "Actin and myosin", muscle (path), tendon (rect, w track), bone (path), mt/tt/bt labels |
| s5 | 78.13–96.90 | Circulation through lungs and tissues | lung, right, left rects + text, a/b/c/d arrow paths, bed (capillary path), tissue (ellipse), exchange (arrow path), capt, tist, art, vein |
| s6 | 96.90–119.23 | The lymphatic return route | blood (path), bloodt, space (rect), cell1-3, out (path), duct (path), node (ellipse), vein (rect), spacet, ductt, nodet, veint, lymph (follows duct) |
| s7 | 119.23–139.63 | Five systems around one piece of tissue | skin (path), nerve (rect) + nervet, muscle (path), blood (rect) + bloodt, lymph (rect) + lympt, sensory/motor/supply/drain arrows, skint, must, comfort "Tightness may ease temporarily", limit "Improved oxygen delivery is unproven" |

## 2. Caption geometry (1080x1920)

Source: `packages/motion-library/src/captions.tsx:42-60`, preset `packages/contracts/src/presets.ts:48`.

- `paddingBottom = 0.24 * 1920 = 460.8 px`, so the plate's bottom edge sits at y ≈ 1459 (0.760).
- fontSize = 0.062 × 1080 = 66.96 px, line-height 1.18, which gives 79 px per line. Plate padding is 18.7 px vertical and 46.9 px horizontal. Background is rgba(15,23,42,0.9), which is effectively opaque. Max width is 88% (950 px). Max height is 2.3 lines.
- Measured plates: a 2-line plate spans x 65–1015, y 1278–1458 (0.666–0.759). A 1-line plate spans y ≈ 1343–1458 (0.70–0.76).
- The bottom 461 px (24%) of every frame is permanently empty.
- Three different caption-band definitions exist in the code:
  - Planner prompt `prompts/studio-plan.md:24`: "Keep labels … above the bottom 18% of the frame", which reserves y > 0.82.
  - Repair prompt `apps/api/src/pipeline/studio-review.ts:246`: "bottom 18%".
  - Layout fitter `packages/video-engine/src/planning/layout.ts:25`: band y 0.68–1.0, with a lift limit of 0.668.
  - **Actual render: y 0.666–0.760.** The planner obeyed its 18% rule (labels at y 0.64–0.72) and still landed directly under the real caption plate. This mismatch is the main origin of the caption collisions.
- Caption paging: pages carry up to 8 tokens or 42 chars, but the preset asks for 4 words / 26 chars. Because of that most pages wrap to 2 lines, which makes the plate taller. 8 pages last less than 0.6 s, and the shortest lasts 2 frames.
- Caption pop: each page enters with a spring from opacity 0 and scale 0.82 (`captions.tsx:44-45,63-64`). The caption therefore blinks out at every page boundary. A sampled frame shows no caption at all at 31.0 s (`full/f_31.png`, page boundary at frame 930), at 23 s, and at 3 s.

## 3. User-reported defects vs frames

| Timestamp | Observation | Element ids | Origin category | Verdict | Evidence |
|---|---|---|---|---|---|
| 13.2–19.4 (worst 15) | "Homeostasis" (green, y 1148–1282) is drawn on top of "Sensing and control", and the glyphs interleave. The planner had placed term at y=0.71, inside the real caption plate. The deterministic repair lifted it to 0.598, straight onto l2. | s1.term, s1.l2 (box also touches l1/l3) | **repair implementation** (fitter only checks the caption band, never collisions between elements), from a **caption placement** contract mismatch | CONFIRMED | `full/f_15.png`, `overview/sheet_01.png`, review `verify-01.png` |
| 26.4–38.2 (29–36) | "Sensory receptor" is 30 px blue text placed on the orange epidermis and crossing its outline, so contrast is low. The layer labels use mixed sizes: Epidermis/Dermis at 0.04, Subcutaneous tissue at 0.028. The opaque caption plate (y 1278–1458) covers the lower ~60% of the subcutaneous rect (y 1171–1420) and the nerve ending (to y 1372). At 31.0 s there is no caption because of the page-start pop. | s2.l4, s2.epi, s2.receptor, s2.sub, s2.nerve, s2.l3 | **typography** + **composition** (label on a fill, linked offset `receptor e 0 -0.03`) + **caption placement** (shapes in the caption band; the fitter moves only text) | CONFIRMED | `full/f_29.png`, `full/f_31.png`, `full/f_33.png`, `full/f_36.png` |
| 38.2–59.4 (43–57) | The nervous system is drawn as a rounded box labelled "Brain and spinal cord", plus a pill for the receptor, a zigzag line and two text boxes. There is no anatomy (no neuron, spinal cord or brain silhouette). The nerve path `…S 57 84 73 84` renders as straight angular segments because of a flattening bug (see section 5). The pulse is a 20 px capsule. From 54.7 to 59.4 s the scene is fully static for about 5 s, and "autonomic nervous system" (57 s) is never shown. | s3.center, s3.ct, s3.nerve, s3.pulse, s3.calm/alert | **creative planning** (box-and-arrow pattern) + **graphics representation** (no anatomical primitives, prompt bans subject silhouettes, `prompts/studio-plan.md:9`) + **rendering capability** (S-curve flattening) + **animation timing** (dead hold) | CONFIRMED | `overview/sheet_03.png`, `full/f_43.png`, `full/f_47.png`, `full/f_50.png`, `full/f_54.png`, `full/f_57.png`, `micro/s3_pulse_39-46.png` |
| 59.4–78.1 (64–78) | The Muscle/Tendon/Bone labels float with no shapes from 59.4 to about 69.7 s, because the labels fade in at 0–0.16 and the shapes only at 0.55–0.73. The sarcomere is thin 2–3 px lines in a large box. "Contraction" is only actl/actr sliding about 54 px (67.4–71.0 s). Myosin heads never move, and the muscle never shortens or bulges. The tendon only grows in width, and the bone never moves. Calcium appears as two pills. After the repair the labels sit on top of the shapes, and the muscle and bone bottoms are under the caption plate (y 1117–1336 vs plate 1278). The caption reads "…energy source called A" / "T P during both contraction and" (74–77 s). | s4.mt/tt/bt, s4.muscle, s4.tendon, s4.bone, s4.actl/actr/myo, s4.ca1/ca2 | **creative planning** (label timing, no causal motion) + **graphics representation** (no deformable muscle or cross-bridge primitive) + **animation timing** + **caption placement**. The ATP split is **narration sync / caption tokenization** (Whisper words "A","T","P" at 75.10–75.54 s) | CONFIRMED | `full/f_64.png`, `full/f_68.png`, `full/f_71.png`, `full/f_74.png`, `full/f_78.png`, `micro/s4_contraction_66-73.png`, `overview/sheet_04.png` |
| 89.5–96.9 (92) | The tissue cell ellipse (y 1345–1499) sits entirely under the opaque caption plate. Only an orange sliver shows below it. The exchange arrow (y 1209–1344) draws at 91.8–95.8 s, mostly under the plate. The repair lifted the "Tissue cell" label to y 0.608, so it now labels empty space to the right of the capillary bed. | s5.tissue, s5.exchange, s5.tist | **caption placement** (plan shapes in the real band) + **repair implementation** (moves label, leaves shape) | CONFIRMED | `full/f_92.png`, `overview/sheet_05.png` |
| 125.8–139.6 (127) | The lymph rect (y 1205–1411) is about 70% under the plate. The "Lymph collects fluid" label (lifted from 0.646 to 0.598) now straddles the rect's top border. The drain arrowhead is drawn before its shaft (gap from y≈1055 to 1135 at 127 s) and touches the "Lymph" label. | s7.lymph, s7.lympt, s7.drain | **caption placement** + **repair implementation** + **rendering capability** (arrowhead subpath not tied to draw) | CONFIRMED | `full/f_127.png`, `micro/s7_128-135.png` |
| 132.7–139.6 (134–138) | "Improved oxygen delivery is unproven" (limit, lifted 0.684→0.588) is overprinted on "Tightness may ease temporarily" (comfort) and runs into the "Blood supplies tissue" box. The supply arrow crosses the "Skeletal muscle" label. The lymph label overlaps its box edge and the drain arrowhead. The caption plate covers the lymph box. | s7.limit, s7.comfort, s7.bloodt/blood, s7.supply, s7.must, s7.lympt, s7.lymph, s7.drain | **repair implementation** (limit/comfort collision created by the fitter) + **composition** (arrow through label) + **caption placement** | CONFIRMED | `full/f_134.png`, `full/f_136.png`, `full/f_138.png`, `overview/sheet_07.png` |

## 4. Defects the user did not report

| Timestamp | Observation | Element ids | Origin category | Evidence |
|---|---|---|---|---|
| whole video | Diagrams occupy roughly y 0.18–0.66 while the bottom 24% of the frame is always empty. Every scene reads as a slide with a title, a small diagram and a caption bar. | all | composition + caption placement | all `overview/` sheets |
| every page change (e.g. 3, 23, 31, 79 s) | The caption disappears or blinks because each page re-enters from opacity 0 and scale 0.82. There are 93 pages, 8 of them shorter than 0.6 s. | captions | caption placement / animation timing | `full/f_31.png`, `overview/sheet_02.png` (col 4) |
| 74–77 | The acronym ATP is captioned as "A" + "T P", split across two pages. | captions page @75.3 s | narration sync (word alignment/tokenization) | `full/f_74.png`, `captions.srt` entries 134-135 |
| 18.5–20.5 and every scene boundary | The cut goes to a near-blank frame, then the whole next scene fades in at once. There is no crossfade, no carry-over of shared objects and no staged entrance. | transitions | composition / animation timing | `micro/transition_s1s2_18.5-20.5.png` |
| 19.4–21, 78–82, 127 | Arrow paths draw their arrowheads in full before the shaft. Only the "motion" subpath animates `draw`, and other subpaths render at full length (`packages/motion-library/src/graphics.tsx:90`). | s2.pressure, s5.a/b/c/d, s7.drain | rendering capability | `micro/transition_s1s2_18.5-20.5.png`, `overview/sheet_05.png` row 1, `full/f_127.png` |
| 38–59, 97–119 | Smooth S/C curves flatten to straight zigzags. The flatness test samples only the parametric midpoint (`packages/contracts/src/path-geometry.ts:288-293`). For symmetric S-curves the midpoint lies on the chord, so recursion stops at depth 0 and draws one straight line. | s3.nerve, s6.blood (kite shape), others | rendering capability | `full/f_54.png`, `overview/sheet_06.png` |
| all scenes | Labels fade in at scene start (0–0.16) before the narration names their object: s2 layer labels at 19.4 s vs "epidermis" 22.3 s, "dermis" 24.6 s, "fat" 27.5 s; s4 labels 10 s early; "Calcium released" at 59.4 s vs "calcium" at 66.5 s. Object entrances themselves are roughly in sync (Homeostasis 13.2–15.3 vs spoken 14.26; tendon 70.8–73.4 vs 72.8; capillary exchange 91.8 vs 92.35). | text labels | creative planning / narration sync (no word anchors; `startWord` is null for every scene) | sheets 02, 04 |
| 54.7–59.4, ~114–119, ~135–139.6 | Long static holds with no motion at all. | s3, s6, s7 | animation timing | sheets 03, 06, 07 |
| 0–19 | The "Change" skin is a yellow box with a notch, the "sensing" element is an empty capsule, and the response is a squiggle. None of them communicates homeostasis or a feedback loop. | s1.skin/scan/response | creative planning / graphics representation | `full/f_15.png` |
| 97–119 | Labels are tiny (0.028 × 1080 ≈ 30 px; "Blood capillaries", "Lymph node", "Lymphatic vessel"). "Vein" is shown as a small blue square. The blood capillary is drawn as a kite outline. | s6.* | typography + graphics representation | `overview/sheet_06.png` |
| 139.6 | The plan's direction ("bring the pathways together around a muscle cell in the final frame") was not delivered. s7 is a box-and-arrow summary. | s7 | creative planning | `overview/sheet_07.png` |
| whole | Duration is 139.6 s against an instructed 90–120 s (brief target 180, plan 192 planned). English output conflicts with the "entire video must be in Hebrew" instruction. The version setting is `en`, so this was likely intentional for this test, but nothing reconciles the conflict. | plan | creative planning / settings | review.json |

## 5. Rendering and engine root causes (code)

- `packages/contracts/src/path-geometry.ts:288-293`: adaptive flattening tests only the curve midpoint against the chord. Symmetric S cubics (`S` after `C`) collapse to a single line segment, which produces the angular zigzag nerves.
- `packages/motion-library/src/graphics.tsx:90`: `draw` applies only to `measured.subpath`. Arrowhead subpaths (`M … L … M … L`) always render at full length, so heads appear before shafts.
- `packages/motion-library/src/captions.tsx:42`: caption bottom padding is 24% in vertical video, which leaves dead space below. Planner/repair/fitter use other band values (section 2).
- `packages/video-engine/src/planning/layout.ts:89-136` (`fitGraphicsToSafeArea`): lifts only text, never shapes. It moves every overflowing label in every graphic, not only the ones a finding names. It never checks overlap with other elements, which is how it created s1.term/l2 and s7.limit/comfort. It puts every lifted label at the same y=0.668 bottom, packing them against the plate.

## 6. What the AI review saw vs reality

- Frames sent: one contact sheet, `review-sheet.jpg` (2184x1928, 4x2 tiles of 540x960 half-scale stills). The 8 samples are late/"final" states at about 17.8, 36.6, 57.x, 76.6, 87.5, 117.4, 138.0 and 95.4 s (s5 twice). No early or intermediate motion states and no scene transitions were sent, and no frame covers the 59.4–69.7 s floating-label period.
- Findings (9): 2 non-repairable (Hebrew, duration) and 7 repairable. The repairable ones are 6 "caption obscures" layout findings for s1, s2, s4, s5, s6, s7, plus "T P" for s4. Accuracy:
  - The layout findings were correct for what was shown.
  - The duration evidence "the editing plan extends to 192 seconds" is wrong. The review prompt passes the plan's `graphic.start/end` (planned 0–26 s etc.), not the compiled timeline (`apps/api/src/pipeline/studio-review.ts:126`).
  - The review missed the generic box-and-line visuals, the contraction that never reads, the flattened curves, the arrowhead-first draws, caption blinking, the empty bottom quarter, the static holds and label/narration lead times. These cannot be seen in 8 end-state stills, and the prompt does not ask for them.
- Repair (`studio-review.ts:154-182`):
  - Only the deterministic `fitGraphicsToSafeArea` ran. It moved 9 labels: s1.term, s2.l3, s4.mt/tt/bt, s5.tist, s6.spacet, s7.lympt, s7.limit.
  - All 7 repairable findings were then filtered out as "handled" by the regex `/overlap|caption|obscur|collision|band/` (line 162). That includes the non-layout "T P" caption finding, so no AI patch call was made.
  - Shapes under the caption (s2.sub, s4.muscle/bone, s5.tissue/exchange, s7.lymph) were never moved.
- Effect of the repair, from the before/after diff and frames:
  - s2.l3 and s6.spacet: fixed (now readable).
  - s4 labels: readable but now on top of the shapes. Shapes are still under the caption.
  - s5.tist: readable but no longer next to the (still hidden) tissue cell.
  - s1.term: **made worse** (new collision with l2).
  - s7.limit: **made worse** (overprints comfort and the blood box).
  - s7.lympt: on the rect border.
- Verification: 6 frames (`verify-sheet.jpg`, 3x2). `planReviewSamples(…, {maxFrames: 6})` covers only s1–s6, so **s7, where the repair did the most damage, was never verified**. The verifier did not confirm the repair; verify-01 clearly shows the new Homeostasis collision. Even so, the repaired plan was recompiled and used for the final render, because `repaired` stays true regardless of `verified` (`studio-review.ts:179-181, 216-226`). The UI state is "unresolved", but the shipped video contains the regressions.
- `validation-report.json` checks only picture size, duration, audio and scene count. It runs no layout or legibility check.

## 7. Origin summary

| Origin | Count of distinct issues | Main items |
|---|---|---|
| caption placement (contract mismatch, plate geometry, pop) | 6 | 18% prompt band vs real 0.666–0.76 plate. Shapes under captions in s2/s4/s5/s7. Blinking pages. Empty bottom 24%. |
| repair implementation | 4 | Text-only global lift with no collision check (s1, s7). Regex swallows non-layout findings. Unverified repair still shipped. s7 not verified. |
| creative planning | 5 | Box-and-arrow vocabulary, labels at t=0, no causal motion in s4, final-frame promise not kept, duration. |
| graphics representation (contract can't express) | 3 | No anatomical/organic primitives, no deformable muscle or cross-bridge cycle, no word-anchored timing (`startWord` is null). |
| rendering capability | 2 | S-curve flattening bug, arrowhead subpaths ignore draw. |
| typography | 2 | 30 px labels, mixed sizes, blue-on-orange receptor label. |
| animation timing | 3 | Static holds of about 5 s, labels well ahead of narration, scene-in fades only. |
| narration sync | 1 | ATP split into A / T P. |
| quality review | 3 | 8 end-state stills only, stale plan durations in the prompt, no motion/transition sampling. |
