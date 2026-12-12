# Wave 2b — fixed interfaces between the three parallel tracks

Read with PHASE7_ARCHITECTURE.md and LIBRARY_DECISIONS.md (LIBRARY_DECISIONS amends the architecture and wins on conflicts).

## Owner map
- **stage** track owns: `packages/motion-library/src/graphics.tsx`, `composition.tsx`, NEW `motion-library/src/stage/**`
  (kits, finish, focus, transitions glue, camera layer), `packages/contracts/src/noise.ts` (new, simplex-noise),
  `packages/contracts/src/choreography.ts` (only to switch idle/shake noise to contracts/noise), `packages/video-engine/src/render/remotion.ts`
  (gl angle per LIBRARY_DECISIONS §0), stage version bump of `studio_render` in `apps/api/src/pipeline/studio-run.ts` (+ its test expectation).
  Adds deps: contracts `simplex-noise@4.0.3`; motion-library `@remotion/transitions@4.0.549`, `@remotion/paths@4.0.549`, `@remotion/shapes@4.0.549`, `roughjs@4.6.6`.
- **objects** track owns: `packages/motion-library/src/objects.tsx` (entry point, keep the export name), NEW `motion-library/src/library/**`,
  NEW `motion-library/src/assets/**`, NEW `motion-library/scripts/build-assets.mjs`, `packages/contracts/src/objects.ts`,
  NEW `packages/contracts/src/asset-registry.generated.ts`, `packages/motion-library/src/icons.tsx`. Adds devDeps per LIBRARY_DECISIONS §3.
- **character** track owns: NEW `packages/motion-library/src/character/**`, NEW `packages/contracts/src/character.ts`
  (pose & expression vocab, rig anchors, `cast.style`), `CastMemberSchema` in `packages/contracts/src/graphics.ts` (ONLY that schema,
  add optional `style: 'rig'|'peep'|'notion'` default rig, and optional `build`, `height` knobs), `packages/contracts/src/semantic.ts` only for
  parsing the cast `style`. Adds deps `@dicebear/core@9.4.3`, `@dicebear/open-peeps@9.4.3`, `@dicebear/notionists@9.4.3`.
- Exports: each track adds its own export lines to `packages/contracts/src/index.ts` / `packages/motion-library/src/index.ts` with minimal isolated edits.
- package.json edits: run `pnpm --filter <pkg> add <dep>@<exact>`; if pnpm lock contention errors, wait 30–60 s and retry. Never edit another track's deps.

## Render-time props (the stage track calls these; the others implement them)
```ts
// objects track — motion-library/src/objects.tsx (existing export, extended; old call shape keeps working)
export function ProceduralObject(props: {
  name: string;            // object name or asset id (e.g. 'planet', 'fx:rocket')
  paint: string | null;    // element fill (hex | linear(..) | radial(..)) — recolour target
  fallback: string;        // default colour from look/preset
  detail: number;          // legacy 'seed' detail level
  variant?: string | null; // e.g. planet: earth|moon|mars|gas; cell: animal|plant; ...
  state?: string | null;   // e.g. contracted|relaxed, open|closed, on|off
  timeSec?: number;        // seconds since graphic start (for built-in idle animation; deterministic)
  light?: number;          // key light direction in degrees (0 = from right, 90 = from top); default 120 (upper-left)
  look?: string | null;    // graphic look id, to pick palette treatment
}): JSX.Element
// contracts/objects.ts must keep PROCEDURAL_OBJECTS[name].{label, anchors, aspect} accurate for every name/asset id,
// plus `objectAspect(name, variant?)` if variants change aspect. Collision checks and anchors rely on it.

// character track — motion-library/src/character/index.tsx
export function CharacterView(props: {
  el: GraphicElement;      // character element (asset = cast id; poses/expressions/colors/state)
  cast: CastMember | null; // resolved from timeline.cast by el.asset (null => default generic figure)
  timeSec: number;         // seconds since graphic start
  sceneSec: number;        // graphic duration in seconds
  widthPx: number; heightPx: number; // drawn box
  light?: number;
  look?: string | null;
  motion?: { vx: number; vy: number }; // on-screen velocity px/s (stage computes from resolved positions) → walk/run cycle
}): JSX.Element
// contracts/character.ts exports CHARACTER_POSES, CHARACTER_EXPRESSIONS, characterAspect(cast?), characterAnchors (head, hand, hand2, foot, chest, eye)
// in fractions of the box; the resolver uses them like object anchors (the stage/character tracks coordinate via this file).
```
The stage track must pass `timeline.cast` down to `GraphicView` (prop), compute `timeSec`, `sceneSec = durationInFrames/fps`,
and velocity from resolving positions at t and t+1 frame.

## Ground truth for timing
`t = frame / max(1, durationInFrames - 1)`, `sceneSec = durationInFrames / fps`, choreography via `resolveElements(..., { sceneSec, camera: cameraAt(graphic, t, sceneSec) })`.
Graphics with `leadInFrames > 0` start drawing `leadInFrames` earlier (the composition Sequence starts at `fromFrame - leadInFrames`),
with `t` still 0 at `fromFrame` (clamp negative t to 0 for element state; the transition presentation runs over the lead-in).

## Quality bar (all tracks)
Each track must build a visual gallery (stills rendered through the real Remotion bundle) in the scratchpad, inspect the images with Read,
and iterate until the output looks like professional flat/semi-flat motion design (3-tone shading, consistent light from upper-left,
soft contact shadows, rim light on dark looks, clean silhouettes, no stray strokes), legible at 1080×1920 and 1920×1080, in at least
two looks (one dark: cinematic; one light: scientific/editorial). Determinism: render the same frame twice → identical hash under `VF_RENDER_GL=swangle`.
No Math.random / Date / performance.now in motion-library or contracts.
