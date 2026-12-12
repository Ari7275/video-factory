# Library evaluation: ready-made asset ecosystems (key: `assets`)

Date: 2026-12-12. The repo was not modified. Spike directory:
`/private/tmp/claude-501/-Users-arivainer-Projects-video-factory/6906a5f2-9942-4153-a8ae-7536f2898701/scratchpad/libeval/assets/`
(`package.json`, `src/`, `scripts/`, `public/`, `out/`). No AI provider was called.

The spike used remotion, @remotion/bundler, @remotion/renderer, @remotion/lottie and @remotion/rive, all at
4.0.549, with React 19.2. Rendering used the repo's Chrome headless shell
(`node_modules/.remotion/chrome-headless-shell/158.0.8127.2-remotion-v3`) on the Apple M5 Mac.

## 1. What was built and measured

| Composition | Contents |
|---|---|
| `Combo` (1080x1920, 90f @30fps) | DiceBear Open Peeps bust with a named expression switch (`calm` to `smileBig` at f45), a Fluent Emoji 3D PNG (rocket), Iconify icons (Fluent color light bulb, re-themed game-icons brain, Phosphor duotone chart), a hand-authored Lottie re-themed through color roles, rough.js rectangle/circle/curve with draw-on and a 4-frame "boil", and a d3-shape area chart fed by seeded simplex-noise. Two looks (`warm`, `cool`) come from props. |
| `Gallery` (still) | The same 10 concepts in 6 icon families, 8 Open Peeps expressions and 4 Notionists. |
| `Rive` (90f) | `vehicles.riv` (the Rive CDN sample) through `RemotionRiveCanvas`. |

Scripts: `scripts/render.mjs` (stills, determinism checks, MP4 at concurrency 1/4/8), `scripts/frames.mjs` (PNG
sequences at concurrency 1 and 8, compared per frame with sha256), `scripts/extract-icons.mjs` (build-time curated
subset extraction from Iconify JSON).

### Timings (M5, warm browser)

| Measurement | Result |
|---|---|
| Webpack bundle (cold / warm cache) | 8.1 s / 2.7 s |
| `renderStill` Combo, 1080x1920 PNG | 336–359 ms each, including a fresh tab |
| `renderStill` Gallery (72 SVG icons + 12 avatars) | 341–374 ms |
| `renderMedia` Combo 90f h264 | c1 7.6 s (84 ms/frame), **c4 3.1 s (34 ms/frame)**, c8 3.3 s |
| `renderFrames` Combo PNG | c1 9.1 s, c8 5.1 s |
| `renderStill` Rive | 1.2 s for the first (wasm download), then 365–447 ms |
| `renderMedia` Rive 90f c4 | 2.3 s |
| `renderFrames` Rive PNG | c1 6.9 s, c8 2.1 s |

These assets do not slow rendering in a way that matters. Concurrency 4 is the sweet spot on this machine.

### Determinism

| Test | Result |
|---|---|
| Combo f60 rendered, then f10 and f89, then f60 again | identical: `2d98c911caf752d4` both times (`out/combo-f60-a.png`, `out/combo-f60-b.png`) |
| Combo f10 rendered out of order | correct state (`out/combo-f10.png`) |
| Combo PNG sequence c1 vs c8 | **0 / 90 frames differ** |
| Combo MP4 c1 vs c4 vs c8 | file hashes and decoded framemd5 differ in all 90 frames |
| Rive f45 rendered twice in fresh tabs, with f80 and f10 in between | identical `2d36240499ecee3d` |
| **Rive PNG sequence c1 vs c8** | **45 / 90 frames differ** (first: 19, 20, 21, 24, …). The maximum luma difference is 1–2/255 (`out/rive-f45-c1-vs-c8.png`). Not bit-exact. |

The MP4 difference comes from the encoder, not the content: the source frames are bit-identical. Compare frames,
not MP4 hashes. The Rive difference comes from `@remotion/rive` advancing the animation by `frame - lastFrame`. That
is stateful, so a tab that renders frames sequentially accumulates float error differently from a tab that jumps
straight to a frame.

Images I inspected: `out/combo-f30-warm.png`, `out/combo-f30-cool.png` (re-theme works for the rough strokes, the
Lottie star, the game-icon, the chart and the Open Peeps clothing), `out/combo-f10.png`, `out/combo-f60-f89.png`
(expression switch, rough boil, chart reveal), `out/gallery-fixed.png` and `out/rive-f45-c1-vs-c8.png`.

### Bugs and pitfalls the spike found

1. **Inline SVG ID collisions.** DiceBear (`id="viewboxMask"`), Fluent and Noto (gradient ids) all share one document
   id space. In `out/gallery.png` the Notionists avatars render as fragments. Prefixing ids per instance
   deterministically fixes it (`out/gallery-fixed.png`). Never use DiceBear `randomizeIds`, because it calls
   `Math.random` (`@dicebear/core/lib/utils/svg.js:73`). Iconify `replaceIDs(body, prefix)` with a fixed prefix is
   deterministic.
2. **rough.js falls back to `Math.random` when `seed` is 0 or unset** (`roughjs/bin/math.js`). Always pass a non-zero
   seed derived from the element id and seed. The "boil" effect is `seed + floor(frame/4)`.
3. **lottie-web nondeterminism and code execution.** It has `Math.random` in text animators with randomized order
   (`rn:1`) and in the expression `random()`. Full lottie-web also evaluates After Effects expressions with `eval`.
   `lottie_light` (168 KB min, versus 306 KB for the full player) has no expression engine and no `eval`. Lint
   bundled Lottie files at ingest: reject expressions (`x` keys), `rn:1`, external images and fonts. Alias
   `lottie-web` to `lottie_light`. Never let the AI author Lottie JSON. The planner references curated ids only.
4. **@remotion/rive loads its wasm from `https://unpkg.com/@rive-app/canvas-advanced@2.31.5/rive.wasm` at render
   time.** This is hardcoded, so rendering needs network access, and the runtime is pinned to 2.31.5 while current
   is 2.59. The wrapper exposes only a linear animation by index or name. It has no state-machine inputs and no
   data-binding or colour control.
5. **Fluent Emoji 3D PNGs are only 256x256.** They are fine up to about 300 px on a 1080-wide frame and soft above
   that. The Fluent *Color* SVGs (Iconify `fluent-emoji`) scale cleanly but average 12–32 KB each and are
   gradient-heavy.
6. Extract a curated subset at build time. Importing whole Iconify sets into the bundle would be far too big:
   fluent-emoji `icons.json` is 104 MB for 3,174 icons. Twelve icons per set measured fluent 140 KB, noto 51 KB,
   openmoji 22 KB, game-icons 21 KB, phosphor 8.6 KB and tabler 3 KB.

## 2. Per-library evaluation

The license column covers commercial use of bundled assets in a local app whose users publish videos.

| Library / set | License | Quality | Re-theme | Size | Verdict |
|---|---|---|---|---|---|
| **rough.js** 4.6.6 | MIT | Good hand-drawn strokes and hachure (see renders) | Full: stroke and fill are parameters | 356 KB in node_modules | **ADOPT** as an optional `finish`/look style ("sketch") for path, rect, ellipse and arrow. Use the generator `toPaths` (pure, no DOM). Seed from the element id plus seed; boil on a fixed step. Last release 2023, stable API. |
| **d3-shape** 3.2.1 | ISC | Smooth Catmull-Rom/monotone curves, areas, arcs, pies | Full | 188 KB | **ADOPT** in contracts or the motion-library for charts, connector curves and arcs. Pure math, no DOM. |
| **simplex-noise** 4.0.3 | MIT | n/a | n/a | 128 KB | **ADOPT** (or a 40-line in-house equivalent) for idle wobble, terrain, particles and organic blobs. It must be given a seeded PRNG (mulberry32). Its default uses `Math.random`. |
| **DiceBear** core + `open-peeps`, `notionists` 9.4.3 | Code MIT. Open Peeps art **CC0** (Pablo Stanley), Notionists **CC0**. Some other styles are CC BY 4.0 (adventurer, personas) | Professional hand-drawn busts. Open Peeps has 30 named faces (`smile, awe, concerned, explaining, rage, eyesClosed, …`), 48 heads, 5 skins and clothing colours | Explicit options: `skinColor`, `clothingColor`, `headContrastColor`, hair and accessories. Maps directly to colour roles | 92 + 368 KB, about 11–19 KB SVG per avatar | **ADOPT** for `character` *faces and busts* and for cast identity: `cast[].style=openPeeps; seed; head; skin; outfit`. Expressions are switched by name, which fits the design's `expressions[]`. Pin the version (core 11 is out; styles are on 9.x). Prefix ids per instance. It is head-and-shoulders only, with no limbs, so it does not replace the articulated rig. |
| **Open Peeps full-body / Humaaans** | **CC0** (verified on openpeeps.com and humaaans.com) | Excellent, a consistent style | Fills can be re-coloured after SVG cleanup | Gumroad, Figma or Sketch download, not on npm | **ADOPT LATER.** Curate about 20–40 body poses offline into a generated SVG module, then reference `pose=` ids. That needs manual design work. Do not download at runtime. |
| **Fluent Emoji** (Iconify `fluent-emoji` Color SVG, 3D PNG) | **MIT** (Microsoft) | The best "premium 3D-ish" look in the test (`out/gallery-fixed.png`, rocket in Combo) | Hard-coded multi-stop gradients. Practically no re-theme beyond a CSS filter or tint | Color SVG 12–32 KB each. 3D PNG 20–45 KB at 256 px only | **ADOPT** as the default "illustrated object" fallback pack. A build-time curated subset of 150–300 concepts, referenced as `asset=fx:rocket`. Ship the MIT notice. Use the 3D PNGs only as small props (≤ 300 px). |
| **Noto Emoji** | **Apache-2.0** (Google) | Good, flatter | As Fluent | 4–6 KB each | **ADOPT** as the second true-colour pack and fallback. Ship the NOTICE. |
| **Phosphor** (`ph`, duotone) / **Tabler** / **Lucide** (already used) | MIT / MIT / ISC | Clean UI icons. Duotone gives two tones | Full: `currentColor`, with duotone at 0.2 opacity | 0.3–0.7 KB each | **ADOPT** Phosphor duotone alongside the existing Lucide set for "label icons" (more concepts, a second tone). Tabler adds nothing over Lucide. |
| **game-icons.net** | **CC BY 3.0**: attribution required | 4,134 bold silhouettes with a wide concept range (DNA, microscope, planet, robot) | Full: single colour | about 1.5 KB each | **ADOPT LATER**, only once the app has an attribution mechanism (a per-video credits list or description text). Until then, REJECT by default. |
| **OpenMoji** | **CC BY-SA 4.0**: attribution plus share-alike | Outlined, flat, less premium | Limited | about 2 KB each | **REJECT.** Share-alike on derived artwork and the attribution burden for user videos are not worth it given Fluent and Noto. |
| **Twemoji** | Graphics **CC BY 4.0** | Flat | Limited | small | **REJECT** (attribution required). Fluent and Noto cover the same need without it. |
| **unDraw** | unDraw license: free commercial, but **"not distribute in packs", "no integrations", no scraping, no AI/ML use**. Its rule of thumb rules out adding the illustrations to an app | High | Single accent colour | n/a | **REJECT.** The license explicitly excludes bundling into a creation app. |
| **Kenney** | **CC0** | Game-style sprites, mostly PNG, some vector | PNG: none | varies | **ADOPT LATER** for specific kits (space, city tiles, particles) if the stage kits need texture. Curate by hand. The style is game-like, not editorial. |
| **Lottie** via `@remotion/lottie` + lottie-web 5.13.0 | Runtime MIT, wrapper under the Remotion license. **LottieFiles free assets** use the *Lottie Simple License*: commercial use OK, no attribution, modifications must keep the same terms, but you may **not compile files to replicate a similar or competing service** | Huge catalogue, but styles vary between authors, which hurts a coherent look | Achievable with a naming convention (`fill:primary`, `stroke:ink`). The spike's `retheme()` rewrote colours by role, verified in the warm/cool renders | lottie-web 25 MB in node_modules, 168 KB min (light) | **ADOPT, limited and curated.** Use it for micro-animations (checkmarks, loaders, confetti, arrows, transitions). Each file is hand-curated with recorded provenance and licence, linted, and re-colour-roled, with the light build. It is deterministic in the spike (`goToAndStop(frame)`, 0/90 diffs). The planner references `lottie=<id>;roles=primary:#..;speed=1;loop=1`. Do not build a bulk LottieFiles importer: that risks the "compile to replicate" clause. Self-authored and CC0 files are safest. |
| **Rive** via `@remotion/rive` 4.0.549 (`@rive-app/canvas-advanced` 2.31.5) | Runtime MIT. Assets are per-file (community files carry varied licences). The editor is proprietary SaaS | Excellent: vector, bones and meshes, state machines (`out/rive-f45-c1-vs-c8.png`) | Not via the Remotion wrapper (no data binding, inputs or colours) | 3 MB wasm, fetched from unpkg at render time | **REJECT for now (ADOPT LATER at most).** Rendering needs the network, frames are not bit-exact (45/90 differ, ≤ 2/255), state machines are not driven, and assets need the proprietary editor. Revisit only with a custom wrapper (local wasm via `locateFile` and `staticFile`, re-advance from 0 each frame, state-machine inputs) and a reason to author `.riv` characters. |
| **@lottiefiles/dotlottie-web** (ThorVG wasm) | MIT | n/a (not rendered) | Theming via dotLottie themes | 7 MB | Not spiked. **ADOPT LATER** candidate if lottie-web's SVG path becomes slow or theming needs dotLottie slots. |
| **trianglify** | **GPL-3.0** | Low-poly backgrounds | n/a | n/a | **REJECT** (GPL). Low-poly is easy to write in-house with Delaunay from `d3-delaunay` (ISC) and the seeded PRNG. |

## 3. How the planner should reference assets (compact, no AI code)

- **One registry in contracts**, generated at build time:
  `ASSET_REGISTRY: Record<AssetId, { family, kind: 'svg'|'png'|'lottie'|'avatar', roles: RoleName[], aspect, license, attribution? }>`.
  The ids are namespaced and short: `fx:rocket`, `noto:brain`, `ph:flask`, `lot:check-pop`, `peep:openPeeps`. The
  prompt lists only the ids and one-line tags (about 3–5 tokens per asset). The validator strips unknown ids (the
  same gating as `IconName`).
- **Node wire** (fits the `semantic.ts` style bag): `kind=object; style asset=fx:rocket;tint=primary` or
  `kind=lottie; style asset=lot:confetti;roles=primary:#ff6b35,ink:#2b2118;speed=1;loop=0`. Characters:
  `cast=[{id:'a', style:'openPeeps', palette:'skin=d08b5b;outfit=e78276', features:'head=medium1'}]` with
  `face=calm@0,smileBig@c2`.
- **Re-theme by family:** monochrome and duotone icons and rough strokes take any look colour. DiceBear takes
  skin, outfit and hair roles. Lottie takes named roles via the ingest naming convention. Fluent, Noto and PNG keep
  their own colours, with at most a `tint` overlay. Record this per asset (`roles: []`) so the validator rejects
  impossible re-themes.
- **Licence gating:** the registry carries the `license`, and the build fails if a CC BY, BY-SA or non-commercial
  asset enters without an `attribution` string. Phase 7 should include only MIT, Apache, ISC and CC0 assets.

## 4. Verdict summary

- **ADOPT now:** rough.js (sketch finish), d3-shape, seeded simplex noise, DiceBear Open Peeps and Notionists
  (CC0 busts and expressions for the cast), Fluent Color SVG and Noto as curated true-colour object packs, Phosphor
  duotone icons, and Lottie as a small curated, linted, light-build micro-animation pack.
- **ADOPT LATER:** full-body Open Peeps and Humaaans poses (CC0, manual curation), Kenney kits (CC0),
  game-icons (once attribution exists), dotlottie-web.
- **REJECT:** unDraw (licence), OpenMoji (BY-SA), Twemoji (BY), trianglify (GPL), Rive through @remotion/rive (network
  wasm, non-bit-exact, no state, proprietary authoring).
- Note: the Remotion packages, including @remotion/lottie and @remotion/rive, are under the Remotion License: free
  for individuals and small companies, with a company licence required above 3 employees. That is unchanged from
  today's dependency.
