import { lookGuide } from './looks';

/**
 * Shared drawing tokens for declarative graphics.
 * The renderer and the planning prompt both read these so diagrams stay legible
 * without becoming one fixed slide template.
 */
export const DESIGN_TOKENS = {
  margin: 0.06,
  stroke: { hairline: 0.004, regular: 0.008, strong: 0.014 },
  type: { label: 0.028, body: 0.04, title: 0.062 },
  palette: {
    ink: '#f8fafc',
    muted: '#94a3b8',
    accent: '#38bdf8',
    accent2: '#f59e0b',
    support: '#34d399',
    danger: '#fb7185',
    surface: '#0b1220',
    line: '#e2e8f0',
  },
  ease: ['easeOut', 'easeInOut', 'spring'] as const,
} as const;

export function designTokenGuide(): string {
  const t = DESIGN_TOKENS;
  return [
    `Margins: ${t.margin} of the frame.`,
    `Stroke widths (fraction of the short side): regular ${t.stroke.regular}, strong ${t.stroke.strong}. Avoid hairlines below ${t.stroke.hairline}.`,
    `Type scale: labels ${t.type.label}, body ${t.type.body}, titles ${t.type.title}. Do not go below the label size for readable text.`,
    `Palette: ink ${t.palette.ink}, muted ${t.palette.muted}, accent ${t.palette.accent}, second ${t.palette.accent2}, support ${t.palette.support}, danger ${t.palette.danger}, dark surface ${t.palette.surface}, line ${t.palette.line}.`,
    'Use one palette across the video. Objects that are compared should differ by position and color, and should be large enough to recognize.',
    'Prefer easeOut or easeInOut. Use spring for a single entrance, not for every element.',
    'Pick one graphic look for the video. A look changes type, surface, stroke and density. Do not default every scene to a dark navy field with cyan lines.',
    lookGuide(),
  ].join('\n');
}
