import {
  PAINT_FORMS,
  STYLE_PRESETS,
  anchorDistance,
  layoutParagraph,
  measurePath,
  paintValid,
  parseLink,
  pointAlong,
  resolveElements,
  sampleTrack,
  type EditingStyle,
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
export interface DiagnoseFrame {
  width: number;
  height: number;
  /** Scene length in seconds for choreography timing. Defaults to the graphic's own length. */
  sceneSec?: number;
  /** Editing style, which picks the graphic font. Omitted measures with every style and keeps the widest. */
  style?: EditingStyle;
}

const HEBREW = /[\u0590-\u05ff]/;

/**
 * Laid out the way the renderer draws graphic text (pre-wrap, heading font, weight, line height).
 * Returns the worst case over the candidate fonts.
 */
function measureGraphicText(el: GraphicElement, sizePx: number, boxW: number, boxH: number, style: EditingStyle | undefined) {
  const styles = style ? [style] : (Object.keys(STYLE_PRESETS) as EditingStyle[]);
  const families = [...new Set(styles.map((s) => (el.type === 'math' ? STYLE_PRESETS[s].bodyFont : STYLE_PRESETS[s].headingFont)))];
  const text = el.text ?? '';
  // Each font is judged on its own, so the worst width and the worst height can come from different fonts.
  let result: { m: ReturnType<typeof layoutParagraph>; wide: boolean; tall: boolean } | null = null;
  for (const family of families) {
    const m = layoutParagraph(text, { family, weight: el.weight, sizePx, lineHeight: HEBREW.test(text) ? 1.25 : 1.15 }, boxW);
    const wide = m.overflowX && m.width > boxW * 1.08;
    const tall = m.lines.length > 1 && m.height > boxH * 1.25 + 1;
    if (!result || (wide && !result.wide) || (!result.wide && !result.tall && tall)) result = { m, wide, tall };
    if (wide) break;
  }
  return result!;
}

export function diagnoseGraphic(graphic: Graphic, frame: DiagnoseFrame): GeometryIssue[] {
  if (graphic.enabled === false) return [];
  const width = frame.width > 1 ? frame.width : 1000;
  const height = frame.height > 1 ? frame.height : 1000;
  const own = graphic.end - graphic.start;
  const sceneSec = frame.sceneSec && frame.sceneSec > 0 ? frame.sceneSec : own > 0 ? own : undefined;
  const opts = sceneSec ? { sceneSec } : undefined;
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
      push({ sceneId: graphic.id, elementId: el.id, t: null, severity: 'warning', code: 'PAINT_INVALID', expected: PAINT_FORMS, actual: `${bad.map(([field, value]) => `${field} "${String(value).slice(0, 48)}"`).join(', ')} drawn with a default color` });
    }
  }
  let previous = new Map<string, { x: number; y: number }>();
  for (const t of timesOf(graphic.elements)) {
    const resolved = resolveElements(graphic.elements, t, width, height, opts);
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
        // Measured with the bundled font tables in the renderer's own wrapping rule. The text box is the
        // element box before scale (the renderer scales text with its box).
        const boxW = Math.abs(node.w);
        const boxH = Math.abs(node.h);
        if (boxW > 8) {
          const { m, wide, tall } = measureGraphicText(el, Math.max(10, size), boxW, boxH, frame.style);
          if (wide || tall) {
            push({
              sceneId: graphic.id,
              elementId: el.id,
              t,
              severity: 'warning',
              code: 'TEXT_OVERFLOW',
              expected: 'Text inside its box',
              actual: wide
                ? `"${el.text.slice(0, 40)}" has a word ${m.width.toFixed(0)} px wide in a ${boxW.toFixed(0)} px box`
                : `"${el.text.slice(0, 40)}" wraps to ${m.lines.length} lines, ${m.height.toFixed(0)} px tall in a ${boxH.toFixed(0)} px box`,
            });
          }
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
  const mid = resolveElements(graphic.elements, 0.5, width, height, opts);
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
