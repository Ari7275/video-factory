# Baseline assessment: "FIVE SECONDS WITHOUT GRAVITY" (gravity), v1

Project: `workspace/projects/90e648d5-a889-4a11-80d6-30a9ed94178a` (version `d2c23aa6…`, one job `a85f77d5…`).
Final: `/Users/arivainer/Downloads/FIVE-SECONDS-WITHOUT-GRAVITY-v1-final.mp4` = `stages/studio_render/4a5cbb955e827936/final.mp4`. It is 1080x1920, 30 fps, 57.59 s, with audio.
Investigation was read-only. No AI calls were made, and no repo or workspace files were modified.

## Evidence files (scratchpad)

Base: `/private/tmp/claude-501/-Users-arivainer-Projects-video-factory/6906a5f2-9942-4153-a8ae-7536f2898701/scratchpad/baseline/gravity/`

- `contact_all.png`: 1 fps overview of the whole video, 10 columns, read left to right then top to bottom, starting at 0 s.
- `overview/o_01.png … o_58.png`: 1 fps frames at 540 px wide. `o_N` is roughly t = N−1 s.
- `full/tNN.png`: full-size 1080x1920 frames at the reported timestamps 1, 4, 7, 10, 12, 13, 16, 19, 22, 25, 27, 28, 31, 34, 37, 40, 42, 43, 46, 50, 54, 57.
- `sheetA.png` (t01, t07, t10, t12, t13, t16), `sheetB.png` (t19, t22, t25, t27, t28, t31), `sheetC.png` (t34, t37, t40, t42, t43, t46), `sheetD.png` (t50, t54, t57). These are full-frame sheets at 540 px per cell.
- `qtr/*.png`: 0.25 s strips (4 fps). `s1open` covers 0–2.5, `s2open` 7.3–9.8, `s3open` 15–17.5, `s3mid` 17.5–22.5, `s4open` 22.7–25.2, `s5open` 30.4–32.9, `s5mid` 32.5–37.5, `s6open` 37.4–39.9, `s7open` 44.8–47.3 and `s7end` 52–57.
- `motion.txt` and `motion_per_sec.txt`: mean absolute frame difference (YAVG of tblend difference, gray, 270 px). It measures how much the picture moves.
- `elements.txt`: dump of every element and track per scene from the final `timeline.json`.

## 1. Scene → time → graphic map (final render)

Scene windows come from narration clip lengths (`studio_render/.../studio-timings.json`). `compile.ts:136` uses these windows, not the plan's `start`/`end`.

| Scene | Window (s) | Graphic label | Main elements |
|---|---|---|---|
| s1 | 0.00–7.49 | Gravity switches off around Earth | glow (ellipse), air (ring), earth (ellipse, repaired), continents, limb, orbit (path), airpts (particles), pull (path arrows), off "GRAVITY: OFF", count "05 SEC LEFT" |
| s2 | 7.49–15.10 | Small drifts at street level | sky, blocks (path), windows, street, person (object), box (object), puddle, drop, drops (particles), count |
| s3 | 15.10–22.83 | Equatorial velocity and a tangent trajectory | earth (ellipse, repaired), eq, eqtext "EQUATOR", origin, link (connect arrow), field (rect card), curve (path "hill"), speed "1,000+ MPH", veltext, tangent, traveler |
| s4 | 22.83–30.48 | Atmospheric expansion and internal pressure | halo, air (ring, scale 0.95→1.17), upper/outer particles, mantle, core, inward (grey arrows fading), pressure (orange arrows), airtxt, ptxt |
| s5 | 30.48–37.57 | Moon and satellite depart orbital curves | earth (object "planet"), wide, inner (orbit paths), moontrack, sattrack, moon (ellipse), sat (path), moontxt, sattxt |
| s6 | 37.57–44.94 | Gravity switches on, matter rushes back | cold/hot ellipses, earth (object "planet"), on "GRAVITY: ON", count "00 SEC LEFT", wait, pull (path arrows), air/water particles, debris (object box) |
| s7 | 44.94–57.59 | Human silhouette beside planetary cross-section | cut (group) containing halo, ground, core, water, air, pressure, person, personbase; airt, watert, pressuret, end1 "5 SECONDS.", end2 "CONSEQUENCES…", count |

Plan-time `start`/`end` values (original durations 8/8/11/8/7/8/14, so s4 starts at 27, s5 at 35, s6 at 42) were never the render timing. They differ from the narrated windows by up to 4 s.

## 2. Global findings

### Systemic rendering and representation defects

1. **Every `object` with a gradient fill renders as a solid black disk.** This is a rendering bug. `graphics.tsx:134` turns `radial(#38bdf8,#102849)` into the CSS string `radial-gradient(circle, …)`, and `graphics.tsx:219` passes it as `fill` into `ProceduralObject`. `objects.tsx:87` then uses it as an SVG `fill` attribute, which is invalid. SVG falls back to black, and `shade()` (`objects.tsx:8-14`) returns the same invalid string for the ring and highlight, so they disappear too. Result: the Earth is a black hole in s5 (30.5–37.6 s, `earth`) and s6 (37.6–44.9 s, `earth`). It was also black in s1 and s3 before the repair (see `stages/studio_review/.../review-sheet.jpg`).
2. **"Ellipses" and "rings" render as pills (stadiums), not ellipses.** `graphics.tsx:186` uses `borderRadius: 9999`, and coordinates are normalized per axis (contract comment `graphics.ts:6`). As a result, w=h does not give a circle: w=0.06 and h=0.06 is 65x115 px. Examples include s4 `mantle`/`core`/`air`/`halo`, s7 `ground`/`core`/`halo`, the s5 `moon` (a vertical capsule), the s1 `air` ring and the s6 `hot` glow. The "cross-section of Earth" in s4 and s7 therefore reads as a capsule or pill, not a planet. Causes: rendering capability (no true ellipse) plus a graphics-representation contract that forces the planner to compensate for aspect ratio by hand. The repair compensated only for the s1/s3 Earth (`h 0.21375 = 0.38·1080/1920`).
3. **Rectangular shadow "boxes" sit behind round shapes.** The cinematic look's `shadow: '0 18px 40px rgba(0,0,0,0.35)'` (`contracts/src/looks.ts:79`) is applied as `boxShadow` to the square outer box of every rect, ellipse and object (`graphics.tsx:149`). It shows as visible dark rectangles: behind the Earth in s1 (`full/t04.png`, box at about x 335–745, y 690–1100), behind the person and box in s2, behind the black Earth in s5, as vertical dark columns in s6, and behind the core and person in s7. These artifacts make the graphics look like "slides".
4. **Animation completes in the first ~1.5 s of each scene, then the picture holds.** Nearly all tracks end by t ≤ 0.2–0.3 of the scene (for example, every s1 track ends by t=0.2, about 1.5 s, see `elements.txt`). The motion energy in `motion_per_sec.txt` is 0.02–0.2 between cuts. The small 1.5–4 peaks are caption page swaps, compared with 11–18 at cuts. There are no loops, no camera move, no Earth rotation, and no secondary motion apart from slow particle drift. The contract allows at most 8 keys per track and 6 tracks per element. It has no rotation of a texture, no camera, no blur or glow, and no loop prop apart from `alongMode`.
5. **The composition uses only the middle 60% of the frame.** Graphics occupy about y 0.15–0.78, and the bottom 24% (y > 1460 px) is empty dark navy in every frame (for example `full/t04.png`). The caption sits inside the graphic area, not below it.
6. **The procedural object library is pictogram-level.** `person`, `box` and `planet` (`objects.tsx`) are flat single-color icons. The city is flat rectangles with line "windows".

### Captions

- Captions are on (`timeline.captions.enabled = true`, 38 pages). The preset is `cinematic`: `fontSizeRatio 0.045`, so fontSize = 0.045·1080 = **48.6 px**, line height 1.18, so 57.3 px.
- Plate geometry (`captions.tsx:43-60`, `plate = true` because there is no video): `paddingBottom = 0.24·1920 = 460.8 px`, so the **plate bottom is at y = 1459 px**. Vertical padding is 13.6 px and horizontal padding 34 px. A 1-line plate spans **y ≈ 1375–1459** (0.716–0.760). A 2-line plate spans **y ≈ 1317–1459** (0.686–0.760). Maximum width is 88% (950 px), centered. The plate is `rgba(15,23,42,0.9)` with words highlighted in #fbbf24.
- The safe-area model disagrees with this. `compositionSafeAreas` (`layout.ts:25-27`) reserves y 0.68–1.0 for captions in tall video. The repair prompt (`studio-review.ts:246`) and the user's brief both say "bottom 18%", which is y > 0.82 (1574 px). The actual caption is at 0.69–0.76. `fitGraphicsToSafeArea` (`layout.ts:89-136`) lifts **text only**. Rings, streets, orbits, satellites and arrows still run under the caption.
- Pagination: pages are cut by word count and character count, not by phrase or scene. Examples: "What if gravity disappeared for just five / seconds?", "…everything that / gravity was holding down can now move / freely.", a 0.17 s page "high." (48.70–48.87), and "balances the planet's internal pressure." running past the s4→s5 cut (27.47–30.50). Some SRT cues overlap (cue 16 ends at 46.976, cue 17 starts at 46.921).
- **Alignment drift:** between about 35.9 and 45 s, caption word times run about 1 s late compared with the actual audio. Silence detection on `voice.wav` shows s5 speech ending at 36.04, silence from 36.04 to 37.60, "Second five." at 37.60–38.38 and "Gravity returns…" from 38.60. `beats.json` puts "orbital" at 37.07, "paths." at 37.31–38.32 (in the silence or the next clip), "Second five" at 38.58 and "Gravity" at 39.56. "toward Earth." is placed at 44.54–45.03, inside the 44.22–44.97 silence. The same drifted timings were given to the reviewer.

### Caption/graphic collisions observed (final MP4)

| t (s) | Element(s) under or touching the caption plate |
|---|---|
| 0–7 | s1 `air` ring bottom and `glow` bottom edge pass behind the 2-line plate (`full/t01.png`, `t04.png`). Minor. |
| 9.5–13.2 | s2 `street` (y 0.71–0.75) and `puddle` (0.70–0.73) are fully hidden under the 2-line plate, and building bases are cut (`full/t10.png`, `t12.png`, `t13.png`). The puddle that water "drifts" from cannot be seen. |
| 16–22 | s3 bottom of `field` card and `curve` base under the plate (`full/t19.png`, `t22.png`). |
| 23–30.5 | s4 bottom of `air` ring and `halo` under the plate. The ring scales to 1.17 and goes further under (`full/t25.png`, `t27.png`, `t28.png`). |
| 31–37.5 | s5 `wide` orbit lower arc under the plate. The `sat` icon descends to y ≈ 0.66+0.05 and touches the plate top at about 35–37 s (`full/t37.png`, `qtr/s5mid.png`). |
| 38–45 | s6 `hot` glow lower lobe under the plate. Minor. |
| 45–56 | s7 `halo`/`ground` bottom under the plate. `pressuret` "INTERNAL PRESSURE" is now above the caption, but its text crosses the `ground` outline stroke (`full/t46.png`, `t50.png`). |
| 54–57 | Not a caption collision, but a text/graphic collision: `end1` "5 SECONDS." overlaps the `person` head (`full/t54.png`, `t57.png`), and `end2` sits over the dimmed pressure arrows. |
| 23–30 | `ptxt` "INTERNAL PRESSURE" crosses the `air` ring stroke after it was lifted to y 0.598 (`full/t28.png`). |

## 3. User-reported defects: verdicts

| # | Timestamp | Observation (from frames) | Element ids | Verdict | Origin |
|---|---|---|---|---|---|
| 1 | 0–7.49 (static from ~1.0 s) | Inward `pull` arrows are gone by 0.75 s, so they vanish before "disappeared" is said at 0.62–1.16. `orbit` draws in by 1.5 s. Between 1.5 and 7.5 s nothing moves except faint `airpts` drift: motion 0.04–0.11/s, against 0.6 at open. There is no rotation or atmosphere change, and the Earth is a flat clip-art globe with a rectangular shadow box. The `orbit` stroke is a hand-drawn, polygonal tilted loop. | earth, continents, limb, orbit, pull, air, glow | **Confirmed** | Creative planning (all tracks end by t≤0.2); animation timing; graphics representation (no rotate or loop primitive); rendering (boxShadow rectangle, pill-shaped `air`/`glow`) |
| 2 | 7.49–15.1 (10–13) | Flat rectangle city. `person` and `box` are pictogram icons, each with a dark rectangle behind it. `person` rises only 0.035 (67 px) over 5.7 s and `box` moves 54 px. Particles are tiny dots. `street` and `puddle` are hidden by the caption. There is a 1 s audio gap mid-sentence (13.29–14.24) before "freely." | person, box, blocks, windows, street, puddle, drop, drops | **Confirmed** | Graphics representation (pictogram object library, no illustration depth); rendering (boxShadow boxes); creative planning (tiny, late motion); caption placement (street hidden); narration (TTS pause) |
| 3 | 15.1–22.83 (16–22) | The globe at left does not rotate. The orange `eq` line and a dotted `link` lead to a card holding a **bell or hill-shaped** `curve` with `tangent` and `traveler`. This reads as a hill or a ski jump, not Earth's curvature. There is no upward arrow to contrast "sideways vs up". `tangent` only draws from about 17.2 s, and the `traveler` slides about 270 px over 4 s. The connection between "equator" and "magnified view" is a weak dotted line. | earth, eq, link, field, curve, tangent, traveler, speed, veltext | **Confirmed** | Creative planning (wrong metaphor, no up-vs-side comparison); graphics representation (no rotating globe or zoom inset primitive); composition (card is a slide-like panel) |
| 4 | 22.83–30.48 (25–28) | The "cross-section" is three nested **capsules** (rendering bug), not a sphere. Grey `inward` arrows and orange `pressure` arrows are co-located and overlap for the first ~2 s. `air` ring scale 0.95→1.17 is barely perceptible. There is no crust, mantle or atmosphere layering and no scale cue. `ptxt` crosses the ring stroke. | halo, air, mantle, core, inward, pressure, upper, outer, ptxt, airtxt | **Confirmed** | Rendering capability (pill ellipses, no aspect-correct circles); creative planning (overlapping arrow sets, weak scale motion); graphics representation (no wedge or cut-away primitive) |
| 5 | 30.48–37.57 (31–37) | The Earth is a **black disk** (object gradient bug) with a rectangle shadow. `wide` and `inner` are wobbly tilted hand-drawn loops that dim to 0.3 opacity. The `moon` is a vertical capsule sliding about 180 px on a straight segment at the top. `sat` drops straight down. Both departures are tiny, and there is no "curved path vs new straight path" comparison (the old path is not ghosted and the departure is not highlighted). The satellite meets the caption. | earth, wide, inner, moon, moontrack, sat, sattrack, moontxt, sattxt | **Confirmed** | Rendering (black planet, pill moon); creative planning (tiny displacement, no contrast); graphics representation (paths are hand-authored in a 0..100 box and come out lumpy); caption placement |
| 6 | 37.57–44.94 (40–43) | Hard cut to a red capsule glow with three static pink arrows (`pull`) pointing at a **black disk** (`earth`, object bug). There is no cyan→red switch inside the scene. After the repair, `hot`, `on`, `count` and `pull` are all static from frame 0 (single key), so the "restore arrows" animation was deleted. Only the particles and `debris` box move. "GRAVITY: ON" is on screen at 37.6 s, while the audio says "Second five" (37.60–38.38) and "Gravity returns" about 38.6 s. | hot, cold, earth, pull, on, count, wait, air, water, debris | **Confirmed** | Rendering (black planet); repair implementation (deleted the switch and draw animations); creative planning (generic arrows); narration sync (≈1 s early relative to the spoken line, and the reviewer's 39.6 s timing was itself misaligned) |
| 7 | 44.94–57.59 (46–57) | The same capsule cross-section as s4 with arrows reversed, so the composition repeats. A tiny `person` icon on the left edge with a rectangle shadow. `water` is a single wavy stroke and `air` is dots. Static from about 47 s: motion 0.02–0.2/s. The final 4 s dims everything to 0.35 behind "5 SECONDS." (which overlaps the person) and "CONSEQUENCES…". There is no climax motion. | cut, halo, ground, core, water, air, pressure, person, personbase, end1, end2, pressuret | **Confirmed** | Creative planning (reuses the s4 layout, no escalation); rendering (pills, shadow boxes); typography (end text collides with person); animation timing |

## 4. Defects the user did not report

| t (s) | Observation | Elements | Origin |
|---|---|---|---|
| all | Bottom 24% of the frame is unused. Graphics are confined to a central 0.6–0.8 wide box, so the frame looks like a card on a dark page. | all | Composition / safe-area model |
| all | Rectangular `boxShadow` boxes behind every ellipse and object. | ellipse, object, rect | Rendering (`graphics.tsx:149`, `looks.ts:79`) |
| all | Countdown text is small: "05 SEC LEFT" is about 30 px tall (fontSize 0.03 × 1080). It is legible but weak as a motif and never animates or ticks. | count | Typography / planning |
| 0–0.75 | Gravity arrows vanish before "disappeared" is spoken, and "GRAVITY: OFF" appears at about 0.6 s with no transition. | pull, off | Animation timing / narration sync |
| 6.4–7.5, 13.3–14.2, 22.1–22.9, 36.0–37.6, 43.7–45.0 | Dead air (0.8–1.6 s) at scene ends, because scene clips are fitted with `-fit.wav` padding. The picture is fully static during it. | — | Narration (clip fitting) |
| 35.9–45 | Caption words lag the audio by about 1 s. "toward Earth." shows during silence. | captions | Narration sync (alignment) |
| 14.27, 48.70 | Orphan caption pages "freely." (0.4 s) and "high." (0.17 s). Phrases split across scene cuts. | captions | Caption pagination |
| 37.6 | Scene changes are near-hard cuts (motion spike in a single frame). "transition: fade" is barely visible, and there is no continuity between scenes despite the brief asking for it. | transition | Composition / rendering capability |
| 30.5–37.6 | `wide`/`inner` orbits fade to 0.3 opacity mid-scene, so the picture gets darker and emptier as the narration builds. | wide, inner | Creative planning |
| 54–57 | `count` fades out and the whole `cut` group dims to 0.35, giving a flat, muddy end frame. | cut, end1, end2 | Planning / typography |
| all | No sound design beyond 2 effects (a click at 0.96 s and a whoosh at 43.6 s). The whoosh is not at the gravity-return cut (37.57). | soundEffects | Planning / sync |

## 5. What the AI review saw and what the repair did

The DB (`ai_invocations`, projectId = 90e6…) shows:

- `studio_plan`: 204 s, 18k input / 10k output tokens.
- 3 × `studio_review`:
  - review: 34 s, 23k input tokens
  - repair: 146 s, **306k input tokens**
  - verify: 16 s, 19k input tokens
- **Frames sent:** 8 stills at scale 0.5, tiled into one 4x2 contact sheet (`studio_review/.../review-sheet.jpg`). They are all "final"-phase samples, at about 92% of each scene, with s7 sampled twice. No intro or mid-scene frames were sent, so the reviewer could not judge the static motion. `review-samples.ts` takes `final` first and then `mid`/`intro` only if budget allows (lines 95–108), and `maxFrames` is 8.
- **The reviewer correctly found:** the black, unrecognizable Earth in s1 and s3, and captions covering "INTERNAL PRESSURE" in s4 and s7.
- **The reviewer missed:** the same black-Earth bug in s5 and s6 (clearly visible in its own sheet), the capsule-shaped "spheres", the rectangle shadow artifacts, caption over street/puddle and over the orbit/satellite, "5 SECONDS." over the person, the empty bottom quarter, the weak s3 metaphor, and the repetitive s4/s7 layout.
- **Timing findings were false positives.** The prompt (`studio-review.ts:126`) gives the model `graphic.start/end` from the plan (27/35/42), but the render uses narration windows (22.83/30.48/37.57) (`compile.ts:136`). The reviewer concluded "cuts lag narration by about 2 s", which was not true of the render. The transcript timings it was given were also about 1 s late in that region (alignment drift).
- **The repair (Codex patch plus `fitGraphicsToSafeArea`) did the following:**
  - s1/s3 `earth`: changed `object(planet)` to `ellipse` with a linear gradient, added `continents` and `limb` paths, corrected h for aspect ratio, and linked `eq`/`link` orange. **Effective**: the Earth is visible in the final render. It still sits in a pill-shaped glow with a rectangle shadow and has no motion.
  - Lifted `eqtext`, `ptxt`, `sattxt` and `pressuret` to y ≈ 0.60. **Partly effective**: the labels are now above the caption, but `ptxt`/`pressuret` cross ring strokes.
  - `adjustTiming` on s3, s4, s5 and s6 start/end. **No effect**: `compile.ts:136` overrides plan start/end with the narration windows.
  - s6: replaced the 3-key cyan→red switch and the `pull` `draw` animation with single static keys (red from frame 0). **Harmful**: it removed the requested abrupt in-scene switch and the arrow animation without moving the cut. Red now appears at the scene cut, 37.57 s.
  - Not touched: the s5/s6 black Earth, pills, shadows, static motion and caption band.
- **Verification** rendered 6 "final" stills (`verify-sheet.jpg`), which still show the black Earth in s5 and s6. It returned "not resolved", but **the unverified repaired plan shipped anyway**. `studio-review.ts:166` keeps `plan = patched.plan`, and `studio-run.ts:412` renders the recompiled timeline whenever `recompiled` is true. The final status was "unresolved", with no rollback.
- Validation (`validation-report.json`) only checks resolution, duration, audio and scene count, so it passed.

## 6. Origin summary

- **Rendering capability:** black gradient objects, pill ellipses, square box-shadows, no true circle/sphere, no glow/blur, near-hard transitions.
- **Graphics representation (contract):** per-axis normalized coordinates, no rotating-texture or camera primitives, few keys and no loops, a pictogram-level object library, and hand-written 0..100 SVG paths that come out lumpy.
- **Creative planning:** front-loaded animation, small displacements, wrong metaphors (s3 hill), reused s4/s7 layout, overlapping arrow sets.
- **Composition:** central card occupying about 60% of the frame, unused bottom 24%, caption inside the graphic area.
- **Caption placement:** caption band at y 0.69–0.76 while prompts claim "bottom 18%"; the fitter handles only text.
- **Narration sync:** fitted-clip dead air, alignment drift of about 1 s around 36–45 s.
- **Quality review:** final-phase stills only, stale plan timings, partial defect detection.
- **Repair implementation:** no-op timing edits, destructive s6 edit, unverified patch shipped.
