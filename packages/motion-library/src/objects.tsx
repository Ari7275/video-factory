import { useId } from 'react';
import { PROCEDURAL_OBJECTS } from '@vf/contracts';
import { baseColor, shade, svgId } from './paint';
import { svgPaint } from './paint-svg';

/**
 * Procedural silhouettes. They are drawn from local geometry, not images.
 * Named anchors live in `@vf/contracts` and stay aligned with these shapes.
 */

/**
 * `paint` is a graphics paint value: `#rrggbb`, `linear(...)` or `radial(...)`.
 * Gradients are drawn through SVG `<defs>`; the darker and lighter tones derive from
 * the first gradient stop.
 */
export function ProceduralObject({ name, paint, fallback, detail }: { name: string; paint: string | null; fallback: string; detail: number }) {
  const id = svgId('obj', useId());
  const body = svgPaint(paint, fallback, id);
  const fill = body.ref;
  const base = baseColor(paint, fallback);
  const ink = shade(base, -40);
  const hi = shade(base, 48);
  const defs = body.def ? <defs>{body.def}</defs> : null;
  const known = !!PROCEDURAL_OBJECTS[name];
  if (!known) {
    return (
      <svg viewBox="0 0 100 100" width="100%" height="100%">
        {defs}
        <rect x="8" y="8" width="84" height="84" rx="12" fill={fill} />
        <text x="50" y="56" textAnchor="middle" fontSize="14" fill="#fff" fontFamily="sans-serif">
          {(name || 'object').slice(0, 10)}
        </text>
      </svg>
    );
  }
  if (name === 'car') {
    return (
      <svg viewBox="0 0 100 70" width="100%" height="100%">
        {defs}
        <ellipse cx="50" cy="62" rx="36" ry="5" fill="rgba(0,0,0,0.18)" />
        <path d="M14 40 L22 24 Q28 14 42 14 L62 14 Q74 14 80 26 L90 38 L90 50 L14 50 Z" fill={fill} />
        <path d="M30 18 L38 18 L36 28 L24 28 Z" fill={hi} opacity="0.9" />
        <path d="M58 18 L72 22 L74 28 L56 28 Z" fill={hi} opacity="0.75" />
        <circle cx="26" cy="52" r="9" fill={ink} />
        <circle cx="76" cy="52" r="9" fill={ink} />
        <circle cx="26" cy="52" r="4" fill={hi} />
        <circle cx="76" cy="52" r="4" fill={hi} />
        <rect x="84" y="36" width="6" height="4" rx="1" fill="#fde68a" />
        {detail > 1 ? <path d="M18 44 H86" stroke={ink} strokeWidth="1.5" opacity="0.35" /> : null}
      </svg>
    );
  }
  if (name === 'train') {
    return (
      <svg viewBox="0 0 120 70" width="100%" height="100%">
        {defs}
        <ellipse cx="60" cy="64" rx="48" ry="4" fill="rgba(0,0,0,0.18)" />
        <rect x="8" y="28" width="86" height="26" rx="6" fill={fill} />
        <rect x="18" y="10" width="28" height="22" rx="4" fill={shade(base, -15)} />
        <rect x="22" y="14" width="18" height="10" rx="2" fill={hi} />
        <rect x="52" y="34" width="14" height="10" rx="2" fill={hi} />
        <rect x="70" y="34" width="14" height="10" rx="2" fill={hi} />
        <rect x="94" y="34" width="16" height="16" rx="2" fill={ink} />
        <circle cx="28" cy="56" r="8" fill={ink} />
        <circle cx="78" cy="56" r="8" fill={ink} />
        <circle cx="28" cy="56" r="3" fill={hi} />
        <circle cx="78" cy="56" r="3" fill={hi} />
      </svg>
    );
  }
  if (name === 'person') {
    return (
      <svg viewBox="0 0 60 100" width="100%" height="100%">
        {defs}
        <circle cx="30" cy="14" r="10" fill={fill} />
        <path d="M16 40 Q30 30 44 40 L48 62 L38 60 L36 96 L24 96 L22 60 L12 62 Z" fill={fill} />
        <path d="M12 46 L4 58" stroke={fill} strokeWidth="6" strokeLinecap="round" />
        {detail > 1 ? <circle cx="26" cy="13" r="1.4" fill={ink} /> : null}
      </svg>
    );
  }
  if (name === 'building') {
    return (
      <svg viewBox="0 0 80 100" width="100%" height="100%">
        {defs}
        <path d="M8 28 L40 6 L72 28 V96 H8 Z" fill={fill} />
        <rect x="34" y="68" width="12" height="28" fill={ink} />
        {[0, 1, 2].map((row) =>
          [0, 1].map((col) => <rect key={`${row}-${col}`} x={18 + col * 28} y={34 + row * 12} width="12" height="8" fill={hi} />),
        )}
      </svg>
    );
  }
  if (name === 'planet') {
    return (
      <svg viewBox="0 0 100 100" width="100%" height="100%">
        {defs}
        {/* A plain globe: lit from the upper left, darker on the night side, thin atmosphere rim. No ring by default. */}
        <circle cx="50" cy="50" r="44" fill={fill} />
        <path d="M50 6 A44 44 0 0 1 50 94 A30 44 0 0 0 50 6 Z" fill={ink} opacity="0.35" />
        <ellipse cx="36" cy="34" rx="14" ry="9" fill={hi} opacity="0.35" transform="rotate(-30 36 34)" />
        <circle cx="50" cy="50" r="44.5" fill="none" stroke={hi} strokeWidth="1.6" opacity="0.55" />
      </svg>
    );
  }
  if (name === 'star') {
    return (
      <svg viewBox="0 0 100 100" width="100%" height="100%">
        {defs}
        <path d="M50 6 L61 38 L96 38 L68 58 L78 92 L50 72 L22 92 L32 58 L4 38 L39 38 Z" fill={fill} />
      </svg>
    );
  }
  if (name === 'laptop') {
    return (
      <svg viewBox="0 0 100 70" width="100%" height="100%">
        {defs}
        <rect x="22" y="8" width="56" height="36" rx="3" fill={ink} />
        <rect x="26" y="12" width="48" height="28" fill={fill} />
        <path d="M10 48 H90 L82 60 H18 Z" fill={shade(base, -20)} />
      </svg>
    );
  }
  if (name === 'screen') {
    return (
      <svg viewBox="0 0 100 80" width="100%" height="100%">
        {defs}
        <rect x="8" y="8" width="84" height="52" rx="4" fill={ink} />
        <rect x="14" y="14" width="72" height="40" fill={fill} />
        <rect x="42" y="62" width="16" height="8" fill={ink} />
      </svg>
    );
  }
  if (name === 'clock') {
    return (
      <svg viewBox="0 0 100 100" width="100%" height="100%">
        {defs}
        <circle cx="50" cy="50" r="40" fill={fill} />
        <circle cx="50" cy="50" r="34" fill="none" stroke={ink} strokeWidth="3" />
        <path d="M50 50 L50 24" stroke={ink} strokeWidth="3" strokeLinecap="round" />
        <path d="M50 50 L68 56" stroke={ink} strokeWidth="3" strokeLinecap="round" />
      </svg>
    );
  }
  if (name === 'flask') {
    return (
      <svg viewBox="0 0 70 100" width="100%" height="100%">
        {defs}
        <path d="M28 8 H42 V28 L62 78 Q66 92 50 92 H20 Q4 92 8 78 L28 28 Z" fill={fill} />
        <path d="M16 70 H54" stroke={hi} strokeWidth="4" />
      </svg>
    );
  }
  if (name === 'mirror') {
    return (
      <svg viewBox="0 0 80 100" width="100%" height="100%">
        {defs}
        <rect x="10" y="6" width="60" height="78" rx="8" fill={fill} stroke={ink} strokeWidth="4" />
        <rect x="36" y="84" width="8" height="12" fill={ink} />
      </svg>
    );
  }
  if (name === 'lamp') {
    return (
      <svg viewBox="0 0 100 60" width="100%" height="100%">
        {defs}
        <rect x="6" y="22" width="28" height="18" rx="4" fill={ink} />
        <path d="M34 24 H48 L70 14 V48 L48 38 H34 Z" fill={fill} />
        <path d="M74 18 H92" stroke={hi} strokeWidth="3" strokeLinecap="round" />
        <path d="M74 31 H96" stroke={hi} strokeWidth="3" strokeLinecap="round" />
        <path d="M74 44 H92" stroke={hi} strokeWidth="3" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 100 80" width="100%" height="100%">
        {defs}
      <path d="M12 28 L50 10 L88 28 V68 H12 Z" fill={fill} />
      <path d="M12 28 L50 46 L88 28" fill="none" stroke={ink} strokeWidth="3" />
    </svg>
  );
}

