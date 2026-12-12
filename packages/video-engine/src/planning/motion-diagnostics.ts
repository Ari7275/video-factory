import {
  anchorDistance,
  measurePath,
  parseLink,
  pointAlong,
  resolveElements,
  sampleTrack,
  type Graphic,
  type GraphicElement,
} from '@vf/contracts';

export interface GeometryIssue {
  sceneId: string;
  elementId: string | null;
  t: number | null;
  severity: 'info' | 'warning' | 'error';
  code: string;
  expected: string;
  actual: string;
}

// Mirrors the renderer's accepted paint (motion-library `parsePaint`). Anything else falls back to a default color.
const PAINT = [
  /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i,
  /^(?:rgba?|hsla?)\(\s*-?[\d.]+%?\s*(?:,\s*-?[\d.]+%?\s*){2,3}\)$/i,
  /^[a-z]{3,20}$/i,
  /^linear\(\s*-?\d{1,4}(?:\.\d+)?\s*,\s*#[0-9a-f]{6}(?:\s*,\s*#[0-9a-f]{6}){1,2}\s*\)$/i,
  /^radial\(\s*#[0-9a-f]{6}(?:\s*,\s*#[0-9a-f]{6}){1,2}\s*\)$/i,
];

function paintValid(value: string | null | undefined): boolean {
  if (!value) return true;
  const v = value.trim();
  return PAINT.some((re) => re.test(v));
}

function timesOf(elements: GraphicElement[]): number[] {
  const times = new Set([0, 0.5, 1]);
  for (const el of elements) {
    for (const track of el.tracks) {
      for (const key of track.keys) times.add(Math.min(1, Math.max(0, key.t)));
    }
  }
  return [...times].sort((a, b) => a - b);
}

/**
 * Evaluates relationships over the graphic. Geometry failures are reported here
 * so a reviewer does not have to discover a broken arrow from a screenshot.
 * Passing checks do not mean the picture is scientifically correct.
 */
export function diagnoseGraphic(graphic: Graphic, frame: { width: number; height: number }): GeometryIssue[] {
  if (graphic.enabled === false) return [];
  const width = frame.width > 1 ? frame.width : 1000;
  const height = frame.height > 1 ? frame.height : 1000;
  const issues: GeometryIssue[] = [];
  const seen = new Set<string>();
  const push = (issue: GeometryIssue) => {
    const key = `${issue.code}:${issue.elementId}:${issue.t ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    issues.push(issue);
  };
  for (const el of graphic.elements) {
    const bad = ([['fill', el.fill], ['stroke', el.stroke]] as const).filter(([, value]) => !paintValid(value));
    if (bad.length) {
      push({ sceneId: graphic.id, elementId: el.id, t: null, severity: 'warning', code: 'PAINT_INVALID', expected: '#rrggbb, linear(deg,#a,#b) or radial(#a,#b)', actual: `${bad.map(([field, value]) => `${field} "${String(value).slice(0, 48)}"`).join(', ')} drawn with a default color` });
    }
  }
  let previous = new Map<string, { x: number; y: number }>();
  for (const t of timesOf(graphic.elements)) {
    const resolved = resolveElements(graphic.elements, t, width, height);
    let visible = graphic.background !== 'transparent';
    for (const el of graphic.elements) {
      const node = resolved.get(el.id);
      if (!node) continue;
      if (!node.valid) {
        push({ sceneId: graphic.id, elementId: el.id, t, severity: 'error', code: 'LINK_INVALID', expected: 'A resolvable relationship', actual: node.reason ?? 'invalid' });
        continue;
      }
      if (node.opacity > 0.05 && el.type !== 'group') visible = true;
      if (node.opacity > 0.2 && el.type !== 'group' && el.type !== 'line' && el.type !== 'arrow' && node.frame.w < 1 && node.frame.h < 1) {
        push({ sceneId: graphic.id, elementId: el.id, t, severity: 'warning', code: 'ZERO_SIZE', expected: 'A visible box', actual: `${node.frame.w.toFixed(1)}×${node.frame.h.toFixed(1)} px` });
      }
      const link = parseLink(el.link);
      if (link.ok && link.link && link.link.kind === 'follow' && !link.link.spread) {
        const follow = link.link;
        const target = graphic.elements.find((e) => e.id === follow.target);
        const targetNode = resolved.get(follow.target);
        if (target?.path && targetNode?.valid && !target.parent && Math.abs(targetNode.rotation) < 0.01 && Math.abs(targetNode.scale - 1) < 0.01) {
          const measured = measurePath(target.path, { width: Math.abs(targetNode.w), height: Math.abs(targetNode.h), mode: follow.mode });
          if (measured.ok) {
            const local = pointAlong(measured.measured, sampleTrack(el.tracks, 'along', t, 0), follow.mode);
            const gap = anchorDistance(node.anchors.center, { x: targetNode.x + local.x, y: targetNode.y + local.y });
            if (gap > 2) {
              push({ sceneId: graphic.id, elementId: el.id, t, severity: 'error', code: 'PATH_DEVIATION', expected: 'On the referenced path', actual: `${gap.toFixed(1)} px away` });
            }
          }
        }
      }
      if (link.ok && link.link?.kind === 'connect') {
        const from = resolved.get(link.link.from)?.anchors[link.link.fromAnchor];
        const to = resolved.get(link.link.to)?.anchors[link.link.toAnchor];
        const startGap = anchorDistance(node.anchors.start, from);
        const endGap = anchorDistance(node.anchors.end, to);
        if (startGap > 1.5 || endGap > 1.5) {
          push({ sceneId: graphic.id, elementId: el.id, t, severity: 'error', code: 'CONNECTOR_GAP', expected: 'Endpoints on the named anchors', actual: `${Math.max(startGap, endGap).toFixed(1)} px` });
        }
      }
      if ((el.type === 'text' || el.type === 'math') && el.text && node.opacity > 0.2) {
        const size = el.fontSize * Math.min(width, height);
        if (el.text.replace(/\s/g, '').length * size * 0.42 > node.frame.w * 1.25 && node.frame.w > 8) {
          push({ sceneId: graphic.id, elementId: el.id, t, severity: 'warning', code: 'TEXT_OVERFLOW', expected: 'Text inside its box', actual: `"${el.text.slice(0, 40)}" is wider than ${node.frame.w.toFixed(0)} px` });
        }
        if (size < Math.min(width, height) * 0.02) {
          push({ sceneId: graphic.id, elementId: el.id, t, severity: 'warning', code: 'TEXT_SMALL', expected: 'At least a label-sized type', actual: `${size.toFixed(0)} px` });
        }
      }
      const prev = previous.get(el.id);
      const center = node.anchors.center;
      if (prev && center && el.type !== 'particles') {
        const jump = Math.hypot(center.x - prev.x, center.y - prev.y);
        const keyed = el.tracks.some((tr) => (tr.prop === 'x' || tr.prop === 'y' || tr.prop === 'along') && tr.keys.length > 1);
        if (!keyed && jump > Math.min(width, height) * 0.45) {
          push({ sceneId: graphic.id, elementId: el.id, t, severity: 'warning', code: 'POSITION_JUMP', expected: 'Continuous motion', actual: `${jump.toFixed(0)} px between samples` });
        }
      }
      if (center) previous.set(el.id, center);
    }
    if (!visible) {
      push({ sceneId: graphic.id, elementId: null, t, severity: 'warning', code: 'BLANK_GRAPHIC', expected: 'A visible object or an intentional solid background', actual: 'Nothing visible' });
    }
  }
  const mid = resolveElements(graphic.elements, 0.5, width, height);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let drawn = 0;
  for (const el of graphic.elements) {
    const node = mid.get(el.id);
    if (!node?.valid || node.opacity < 0.2 || el.type === 'group') continue;
    drawn += 1;
    minX = Math.min(minX, node.frame.x);
    minY = Math.min(minY, node.frame.y);
    maxX = Math.max(maxX, node.frame.x + node.frame.w);
    maxY = Math.max(maxY, node.frame.y + node.frame.h);
  }
  if (drawn >= 4 && graphic.background !== 'transparent') {
    const area = Math.max(0, maxX - minX) * Math.max(0, maxY - minY);
    if (area > 0 && area < width * height * 0.18) {
      issues.push({ sceneId: graphic.id, elementId: null, t: 0.5, severity: 'warning', code: 'SMALL_SCENE', expected: 'The diagram uses the frame', actual: `${Math.round((area / (width * height)) * 100)}% of the frame` });
    }
  }
  return issues;
}
