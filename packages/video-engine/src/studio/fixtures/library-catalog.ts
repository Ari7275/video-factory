import type { StudioProviderPlan } from '@vf/contracts';

/**
 * A deterministic provider response for tests and the offline illustrated render.
 * It is not a second renderer. Production code compiles these nodes with the same function a live model response uses.
 * The subject is a library catalog so the pictures are not tied to a physiology keyword.
 */
type Node = StudioProviderPlan['scenes'][number]['graphic'] extends infer G ? (G extends { nodes: infer N } ? N extends readonly (infer Item)[] ? Item : never : never) : never;

function node(partial: Pick<Node, 'id' | 'kind' | 'x' | 'y' | 'w' | 'h'> & Partial<Node>): Node {
  return {
    parent: null,
    fill: null,
    text: null,
    style: null,
    data: null,
    motion: null,
    ...partial,
  };
}

function graphic(id: string, label: string, nodes: Node[]): NonNullable<StudioProviderPlan['scenes'][number]['graphic']> {
  return {
    id,
    label,
    start: 0,
    end: 1,
    background: 'solid',
    color: null,
    enabled: true,
    look: 'scientific',
    fidelity: 'illustrative',
    nodes,
  };
}

/** Motion keys are time@value. A fade-in finishes early; it does not end at a low opacity. */
const fade = 'opacity:0@0:easeOut,0.2@1:easeOut';

export function libraryCatalogFixture(): StudioProviderPlan {
  return {
    title: 'How a catalog finds a book',
    language: 'en',
    interpretation:
      'A library catalog turns a question into a subject and then into one shelf. The video leaves out lending rules and opening hours because the source does not describe them.',
    direction: 'Light scientific diagrams. One idea per scene. A chart shows the search getting smaller. No title card stands in for a picture.',
    music: true,
    soundEffects: [
      { at: 8, kind: 'whoosh' },
      { at: 27, kind: 'pop' },
    ],
    scenes: [
      {
        id: 's1',
        title: 'A map of the shelves',
        spokenText: 'A library catalog is a map. It does not hold the books. It tells you which shelf can.',
        purpose: 'Open with the idea of a map, not a definition card.',
        durationSec: 8,
        sourceRefs: ['s1'],
        graphic: graphic('s1', 'A map of the shelves', [
          node({ id: 'title', kind: 'text', x: 0.07, y: 0.06, w: 0.7, h: 0.1, fill: '#0f172a', text: 'A map, not the book', style: 'font=0.05;weight=800;align=start', motion: fade }),
          node({ id: 'sh1', kind: 'rect', x: 0.08, y: 0.24, w: 0.16, h: 0.4, fill: '#e2e8f0', style: 'radius=0.012;stroke=#0369a1;sw=0.005', motion: fade }),
          node({ id: 'sh2', kind: 'rect', x: 0.28, y: 0.24, w: 0.16, h: 0.4, fill: '#e2e8f0', style: 'radius=0.012;stroke=#0369a1;sw=0.005', motion: 'opacity:0.08@0:easeOut,0.28@1:easeOut' }),
          node({ id: 'sh3', kind: 'rect', x: 0.48, y: 0.24, w: 0.16, h: 0.4, fill: '#dbeafe', style: 'radius=0.012;stroke=#0369a1;sw=0.006', motion: 'opacity:0.14@0:easeOut,0.34@1:easeOut' }),
          node({ id: 'sh4', kind: 'rect', x: 0.68, y: 0.24, w: 0.16, h: 0.4, fill: '#e2e8f0', style: 'radius=0.012;stroke=#0369a1;sw=0.005', motion: 'opacity:0.2@0:easeOut,0.4@1:easeOut' }),
          node({ id: 'mark', kind: 'text', x: 0.48, y: 0.38, w: 0.16, h: 0.1, fill: '#0369a1', text: 'Here', style: 'font=0.03;weight=700', motion: 'opacity:0.35@0:easeOut,0.5@1:easeOut' }),
          node({ id: 'aisle', kind: 'path', x: 0.08, y: 0.68, w: 0.76, h: 0.08, style: 'stroke=#b45309;sw=0.01', data: 'M0 50 L100 50', motion: 'draw:0.15@0:linear,0.55@1:easeOut' }),
          node({ id: 'walker', kind: 'follower', x: 0, y: 0, w: 0.035, h: 0.045, fill: '#b45309', data: 'target=aisle;mode=forward', motion: 'along:0@0:linear,1@1:easeInOut' }),
        ]),
      },
      {
        id: 's2',
        title: 'Question to shelf',
        spokenText: 'You start with a question. The catalog turns that question into a subject, and the subject into a shelf.',
        purpose: 'Show the three-step relationship.',
        durationSec: 9,
        sourceRefs: ['s2'],
        graphic: graphic('s2', 'Question to shelf', [
          node({ id: 'title', kind: 'text', x: 0.07, y: 0.07, w: 0.8, h: 0.1, fill: '#0f172a', text: 'Question, subject, shelf', style: 'font=0.046;weight=800;align=start', motion: fade }),
          node({ id: 'q', kind: 'rect', x: 0.06, y: 0.32, w: 0.24, h: 0.24, fill: '#0369a1', style: 'radius=0.02', motion: fade }),
          node({ id: 'qt', kind: 'text', x: 0.06, y: 0.36, w: 0.24, h: 0.16, fill: '#f8fafc', text: 'Question', style: 'font=0.032;weight=700', motion: fade }),
          node({ id: 'a1', kind: 'connector', x: 0, y: 0, w: 0.06, h: 0.02, fill: '#0f172a', data: 'from=q.e;to=s.w', motion: 'draw:0.2@0:linear,0.45@1:easeOut' }),
          node({ id: 's', kind: 'rect', x: 0.38, y: 0.32, w: 0.24, h: 0.24, fill: '#0f766e', style: 'radius=0.02', motion: 'opacity:0.12@0:easeOut,0.32@1:easeOut' }),
          node({ id: 'st', kind: 'text', x: 0.38, y: 0.36, w: 0.24, h: 0.16, fill: '#f8fafc', text: 'Subject', style: 'font=0.032;weight=700', motion: 'opacity:0.12@0:easeOut,0.32@1:easeOut' }),
          node({ id: 'a2', kind: 'connector', x: 0, y: 0, w: 0.06, h: 0.02, fill: '#0f172a', data: 'from=s.e;to=f.w', motion: 'draw:0.35@0:linear,0.6@1:easeOut' }),
          node({ id: 'f', kind: 'rect', x: 0.7, y: 0.32, w: 0.24, h: 0.24, fill: '#b45309', style: 'radius=0.02', motion: 'opacity:0.22@0:easeOut,0.42@1:easeOut' }),
          node({ id: 'ft', kind: 'text', x: 0.7, y: 0.36, w: 0.24, h: 0.16, fill: '#f8fafc', text: 'Shelf', style: 'font=0.032;weight=700', motion: 'opacity:0.22@0:easeOut,0.42@1:easeOut' }),
        ]),
      },
      {
        id: 's3',
        title: 'The call number',
        spokenText: 'A call number is an address. Letters name the subject. Numbers name the shelf. The last mark names the book.',
        purpose: 'Break one address into parts and connect them.',
        durationSec: 10,
        sourceRefs: ['s3'],
        graphic: graphic('s3', 'The call number', [
          node({ id: 'title', kind: 'text', x: 0.07, y: 0.06, w: 0.8, h: 0.1, fill: '#0f172a', text: 'One address, three parts', style: 'font=0.046;weight=800;align=start', motion: fade }),
          node({ id: 'box1', kind: 'rect', x: 0.08, y: 0.28, w: 0.22, h: 0.28, fill: '#0369a1', style: 'radius=0.02', motion: fade }),
          node({ id: 't1', kind: 'text', x: 0.08, y: 0.34, w: 0.22, h: 0.12, fill: '#f8fafc', text: 'QA', style: 'font=0.05;weight=800', motion: fade }),
          node({ id: 'l1', kind: 'text', x: 0.08, y: 0.44, w: 0.22, h: 0.08, fill: '#dbeafe', text: 'Subject', style: 'font=0.026;weight=600', motion: 'opacity:0.2@0:easeOut,0.4@1:easeOut' }),
          node({ id: 'box2', kind: 'rect', x: 0.39, y: 0.28, w: 0.22, h: 0.28, fill: '#0f766e', style: 'radius=0.02', motion: 'opacity:0.12@0:easeOut,0.32@1:easeOut' }),
          node({ id: 't2', kind: 'text', x: 0.39, y: 0.34, w: 0.22, h: 0.12, fill: '#f8fafc', text: '76.9', style: 'font=0.046;weight=800', motion: 'opacity:0.12@0:easeOut,0.32@1:easeOut' }),
          node({ id: 'l2', kind: 'text', x: 0.39, y: 0.44, w: 0.22, h: 0.08, fill: '#ccfbf1', text: 'Shelf', style: 'font=0.026;weight=600', motion: 'opacity:0.2@0:easeOut,0.4@1:easeOut' }),
          node({ id: 'box3', kind: 'rect', x: 0.7, y: 0.28, w: 0.22, h: 0.28, fill: '#b45309', style: 'radius=0.02', motion: 'opacity:0.22@0:easeOut,0.42@1:easeOut' }),
          node({ id: 't3', kind: 'text', x: 0.7, y: 0.34, w: 0.22, h: 0.12, fill: '#f8fafc', text: 'C38', style: 'font=0.046;weight=800', motion: 'opacity:0.22@0:easeOut,0.42@1:easeOut' }),
          node({ id: 'l3', kind: 'text', x: 0.7, y: 0.44, w: 0.22, h: 0.08, fill: '#ffedd5', text: 'Book', style: 'font=0.026;weight=600', motion: 'opacity:0.25@0:easeOut,0.45@1:easeOut' }),
          node({ id: 'c1', kind: 'connector', x: 0, y: 0, w: 0.08, h: 0.02, fill: '#0f172a', data: 'from=box1.e;to=box2.w', motion: 'draw:0.3@0:linear,0.55@1:easeOut' }),
          node({ id: 'c2', kind: 'connector', x: 0, y: 0, w: 0.08, h: 0.02, fill: '#0f172a', data: 'from=box2.e;to=box3.w', motion: 'draw:0.45@0:linear,0.7@1:easeOut' }),
        ]),
      },
      {
        id: 's4',
        title: 'The search narrows',
        spokenText: 'Each step throws away the books that cannot be the one you want. Thousands become a subject, then a shelf, then a single book.',
        purpose: 'Show the count falling, using the quantities in the source.',
        durationSec: 9,
        sourceRefs: ['s4'],
        graphic: graphic('s4', 'The search narrows', [
          node({ id: 'title', kind: 'text', x: 0.07, y: 0.06, w: 0.8, h: 0.1, fill: '#0f172a', text: 'The search gets smaller', style: 'font=0.046;weight=800;align=start', motion: fade }),
          node({
            id: 'chart',
            kind: 'chart',
            x: 0.1,
            y: 0.22,
            w: 0.78,
            h: 0.5,
            fill: '#0369a1',
            data: 'mode=bar;values=80,36,14,4;labels=All|Topic|Shelf|One',
            motion: fade,
          }),
        ]),
      },
      {
        id: 's5',
        title: 'Two ways to look',
        spokenText: 'Browsing checks every spine. The catalog walks you to one shelf. You still have to read the book.',
        purpose: 'Compare the two searches and stop before a false promise.',
        durationSec: 9,
        sourceRefs: ['s5'],
        graphic: graphic('s5', 'Two ways to look', [
          node({ id: 'title', kind: 'text', x: 0.07, y: 0.06, w: 0.8, h: 0.1, fill: '#0f172a', text: 'Every spine, or one shelf', style: 'font=0.046;weight=800;align=start', motion: fade }),
          node({ id: 'left', kind: 'rect', x: 0.08, y: 0.24, w: 0.36, h: 0.28, fill: '#0369a1', style: 'radius=0.02', motion: fade }),
          node({ id: 'sp1', kind: 'rect', x: 0.12, y: 0.3, w: 0.015, h: 0.16, fill: '#dbeafe', motion: fade }),
          node({ id: 'sp2', kind: 'rect', x: 0.16, y: 0.3, w: 0.015, h: 0.16, fill: '#dbeafe', motion: 'opacity:0.1@0:easeOut,0.3@1:easeOut' }),
          node({ id: 'sp3', kind: 'rect', x: 0.2, y: 0.3, w: 0.015, h: 0.16, fill: '#dbeafe', motion: 'opacity:0.16@0:easeOut,0.36@1:easeOut' }),
          node({ id: 'sp4', kind: 'rect', x: 0.24, y: 0.3, w: 0.015, h: 0.16, fill: '#dbeafe', motion: 'opacity:0.22@0:easeOut,0.42@1:easeOut' }),
          node({ id: 'll', kind: 'text', x: 0.08, y: 0.54, w: 0.36, h: 0.08, fill: '#0f172a', text: 'Every spine', style: 'font=0.032;weight=700', motion: fade }),
          node({ id: 'right', kind: 'rect', x: 0.56, y: 0.24, w: 0.36, h: 0.28, fill: '#0369a1', style: 'radius=0.02', motion: 'opacity:0.15@0:easeOut,0.35@1:easeOut' }),
          node({ id: 'one', kind: 'rect', x: 0.72, y: 0.3, w: 0.02, h: 0.16, fill: '#f8fafc', motion: 'opacity:0.3@0:easeOut,0.5@1:easeOut' }),
          node({ id: 'rl', kind: 'text', x: 0.56, y: 0.54, w: 0.36, h: 0.08, fill: '#0f172a', text: 'One shelf', style: 'font=0.032;weight=700', motion: 'opacity:0.15@0:easeOut,0.35@1:easeOut' }),
          node({ id: 'note', kind: 'text', x: 0.12, y: 0.72, w: 0.76, h: 0.08, fill: '#475569', text: 'The catalog finds the shelf. It does not read the book.', style: 'font=0.028;align=start', motion: 'opacity:0.4@0:easeOut,0.6@1:easeOut' }),
        ]),
      },
    ],
  };
}

export const LIBRARY_SOURCE = [
  'A catalog is a map of the shelves. It stores locations, not the books themselves.',
  'A question is matched to a subject. The subject is matched to a shelf.',
  'A call number has three parts. Letters name the subject. Numbers name the shelf. The cutter names the book.',
  'A search can start from thousands of records, narrow to a subject, then a shelf, then one book.',
  'Browsing reads every spine. A catalog points to one shelf. Neither one reads the book for you.',
].join('\n\n');
