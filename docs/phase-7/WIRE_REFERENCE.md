# Studio wire reference (Phase 7)

Implemented in `packages/contracts/src/semantic.ts` (parsing), `graphics.ts` (stored shape) and
`choreography.ts` (evaluation). Every new field is optional in Zod and nullable in the strict JSON schema,
so older provider outputs still parse. Anything unknown or out of range is clamped or replaced by a safe default;
one bad node never drops the graphic.

## Time references
- `0.42` scene-normalized time (0..1, clamped).
- `cN` the N-th entry of the graphic's `cues` (1-based). Its provisional time is the phrase's `@hint`, or
  `N/(count+1)`. Compose rewrites it from narration word timings (`resolveCueTimes` + `applyCueTimes`).
  A reference to a cue that does not exist is ignored (the item falls back or is skipped).
- Cue refs work in `enter/exit/emph/pose/face/color`, in `focus`, and as the key time in `camera`.
  Ordinary element tracks (`prop:t@v`) take numbers only.

## Plan level
```
"cast": [{ "id": "ava", "body": "human|robot|creature", "name": "Ava",
           "palette": "skin=#c68642;hair=#2b1b12;outfit=#2563eb;accent=#f59e0b",
           "features": "hair=short;glasses=1;build=slim" }]          // max 4
```
id: `[A-Za-z0-9_-]{1,24}` (spaces become `-`; duplicates dropped). Colors must be `#rrggbb`. Features: up to 8
`token=token` pairs (16 chars each). Unknown body becomes `human`.

## Graphic level (studio wire)
| field | syntax | notes |
|---|---|---|
| `cues` | `["the Earth", "pulls the Moon@0.7"]` | max 8, phrase ≤120 chars, quoted from this scene's spokenText, in spoken order |
| `stage` | `kit=space;time=night;seed=3;horizon=0.72;palette=warm` | kits: space sky landscape city interior lab ocean underwater micro abstract studio night-city desert forest (unknown → abstract, `none`/null → no stage). time day/dusk/night. palette = name token or `#hex` |
| `camera` | `zoom:0@1,c2@1.3:easeInOut;x:0@0.5,1@0.62\|shake=0.2` | props x y (focus point, frame fractions 0..1), zoom (1..6), rot (−45..45°). Keys `t@v[:ease]`, ≤12 per prop. shake 0..1 |
| `finish` | `vignette=0.3;grain=0.1;haze=0.2;glow=0.3;light=300` | each 0..1; light = key-light direction in degrees |
| `transition` | `kind=fade;dur=0.6` or `fade` | cut fade push zoom iris wipe match (unknown → cut); dur 0..2 s |
| `focus` | `target@c1-c3\|other@0.5-0.9` | dims everything but `target` (an element id) in the window; missing end = scene end; max 6; unknown targets dropped |
| `intent` | `{"understand":"…","change":"…","takeaway":"…"}` | ≤200 chars each; planner reasoning |

Eases: `linear easeInOut easeOut spring backOut expoOut sineInOut`.

## Node `kind`
All previous kinds plus `character`: `data: "cast=<castId>"` (or style `asset=<castId>`). Box = the figure's
bounding box. Use `style variant=` for outfit/variant, `motion pose=… face=…` for acting.

## Node `style` (new keys, in the same `;` bag)
| key | values |
|---|---|
| `depth` | −1 far … 0 subject … +1 foreground (clamped). Parallax = 1 + 0.35·depth; children inherit |
| `role` | subject support label decor |
| `variant`, `state` | token ≤24, e.g. `variant=moon`, `state=open` |
| `aspect` | intrinsic w/h (0.05..20); drawing and anchors are fitted inside the box, centered. `aspect=0` disables. Known objects get their intrinsic aspect automatically |
| `lead` | `1` draws a leader line from a label to its target |

## Node `motion` (new segments; mix freely with tracks, separated by `;`)
| segment | example | meaning |
|---|---|---|
| `enter=` | `enter=pop@c2/0.8` | preset @ time / duration seconds. Hidden before it starts. Presets: fade rise drop pop grow draw wipe slideL slideR unfold zoomIn typewrite (unknown → fade) |
| `exit=` | `exit=fade@0.95` | fade sink shrink slideL slideR zoomOut. Hidden after it ends |
| `emph=` | `emph=pulse@c3,shake@0.8` | max 3: pulse shake glow nudge bounce flash (unknown → pulse) |
| `idle=` | `idle=bob` | continuous after the enter settles: bob float sway spin breathe twinkle drift pulse (unknown → none) |
| `stagger=` | `stagger=0.08` | on a group: children without their own enter inherit the group's enter (default rise), each 0.08 s later |
| `pose=` | `pose=stand@0,point@c2:backOut,shrug@0.8` | character pose keys (token names) |
| `face=` | `face=neutral@0,surprised@c2` | character expression keys (snap) |
| `color=` | `color=#22d3ee@0,#f43f5e@c3` | animated fill, hex only, max 8 |

Default durations: enter 0.6 s (pop 0.55, draw 0.9, wipe/unfold/zoomIn 0.7, typewrite ≈ 0.035 s per character),
exit 0.45 s, emph 0.7 s. Cue-anchored motion starts 0.1 s before the word. `at` without a time defaults to 0
(enter), 0.92 (exit), 0.5 (emph).

## Limits (compile-time caps)
32 wire nodes → ≤80 elements; ≤10 tracks per element (first per prop wins); ≤12 keys per track; chart/particle
values ≤8; labels ≤8 × 24 chars. Fills/strokes: `#rrggbb`, `linear(deg,#a,#b[,#c])`, `radial(#a,#b[,#c])` only —
anything else (e.g. `url(...)`) becomes null.

## Example 1: scientific scene (Moon falls around the Earth)
```json
{"id":"orbit","label":"Why the Moon orbits","start":0,"end":0,"background":"solid","color":"#050816",
 "enabled":true,"look":"scientific","fidelity":"conceptual",
 "cues":["the Moon is falling","toward the Earth","sideways speed"],
 "stage":"kit=space;time=night;seed=7","camera":"zoom:0@1,c3@1.25:easeInOut;x:0@0.5,c3@0.56",
 "finish":"vignette=0.35;glow=0.3","transition":"kind=zoom;dur=0.6","focus":"moon@c1-c2",
 "intent":{"understand":"Orbit = falling + sideways motion","change":"Velocity arrow appears","takeaway":"The Moon keeps missing the Earth"},
 "nodes":[
  {"id":"earth","parent":null,"kind":"object","x":0.38,"y":0.36,"w":0.24,"h":0.24,"fill":"#2563eb","text":null,
   "style":"variant=earth;role=subject;depth=0","data":"planet","motion":"enter=grow@0;idle=spin"},
  {"id":"path","parent":null,"kind":"path","x":0.2,"y":0.18,"w":0.6,"h":0.6,"fill":null,"text":null,
   "style":"stroke=#94a3b8;sw=0.004;dash=2;role=decor","data":"M50 0 A50 50 0 1 1 49.9 0","motion":"enter=draw@c1/1.2"},
  {"id":"moon","parent":null,"kind":"follower","x":0,"y":0,"w":0.06,"h":0.06,"fill":"#e5e7eb","text":null,
   "style":"variant=moon;role=subject","data":"target=path;mode=repeat","motion":"enter=pop@c1;emph=pulse@c2"},
  {"id":"pull","parent":null,"kind":"connector","x":0,"y":0,"w":0,"h":0,"fill":"#f59e0b","text":null,
   "style":"sw=0.006","data":"from=moon.center;to=earth.center","motion":"enter=draw@c2/0.5"},
  {"id":"pull-l","parent":null,"kind":"label","x":0,"y":0,"w":0.2,"h":0.05,"fill":null,"text":"gravity",
   "style":"font=0.03;lead=1;role=label","data":"target=pull;anchor=center;dy=-0.03","motion":"enter=fade@c2"},
  {"id":"v","parent":null,"kind":"arrow","x":0.62,"y":0.16,"w":0.16,"h":0.0,"fill":"#22d3ee","text":null,
   "style":"sw=0.006","data":null,"motion":"enter=draw@c3/0.6;emph=nudge@0.85"}
 ]}
```

## Example 2: character scene (cast member `unit7`)
Plan: `"cast":[{"id":"unit7","body":"robot","name":"Unit 7","palette":"outfit=#94a3b8;accent=#22d3ee","features":"eyes=round;antenna=1"}]`
```json
{"id":"discovery","label":"The photo","start":0,"end":0,"background":"solid","color":"#0b1020",
 "enabled":true,"look":"cinematic","fidelity":"illustrative",
 "cues":["wakes up","an old photo","it is not real"],
 "stage":"kit=interior;time=night;seed=4;horizon=0.7","camera":"zoom:0@1,c2@1.15:easeInOut|shake=0.05",
 "finish":"vignette=0.45;grain=0.12;light=300","transition":"kind=fade;dur=0.5","focus":"photo@c2-c3",
 "intent":{"understand":"The robot finds a memory","change":"The photo glitches","takeaway":"The memory is synthetic"},
 "nodes":[
  {"id":"desk","parent":null,"kind":"object","x":0.5,"y":0.62,"w":0.4,"h":0.25,"fill":"#3f3f46","text":null,
   "style":"depth=0.3;role=support","data":"box","motion":null},
  {"id":"bot","parent":null,"kind":"character","x":0.18,"y":0.28,"w":0.24,"h":0.6,"fill":null,"text":null,
   "style":"role=subject","data":"cast=unit7",
   "motion":"enter=rise@c1;pose=sit@0,stand@c1,reach@c2:backOut,shrug@c3;face=neutral@0,surprised@c2,sad@c3;idle=breathe"},
  {"id":"photo","parent":null,"kind":"rect","x":0.6,"y":0.5,"w":0.14,"h":0.1,"fill":"#e7c27a","text":null,
   "style":"radius=0.01;role=subject","data":null,"motion":"enter=pop@c2;emph=glow@c2,shake@c3;color=#e7c27a@0,#f43f5e@c3"},
  {"id":"tag","parent":null,"kind":"label","x":0,"y":0,"w":0.22,"h":0.05,"fill":"#f43f5e","text":"SYNTHETIC",
   "style":"font=0.032;weight=800","data":"target=photo;anchor=n","motion":"enter=typewrite@c3"}
 ]}
```
