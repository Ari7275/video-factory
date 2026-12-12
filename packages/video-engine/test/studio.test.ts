import { DEFAULT_GENERATION_SETTINGS, StudioPlanSchema, type StudioSection } from '@vf/contracts';
import { describe, expect, it } from 'vitest';
import { compileStudioTimeline } from '../src/studio/compile';
import { planStudioLocal } from '../src/studio/local-plan';

const section = (id: string, text: string, extra: Partial<StudioSection> = {}): StudioSection => ({
  id,
  assetId: null,
  page: null,
  heading: null,
  text,
  startSec: null,
  endSec: null,
  ...extra,
});

const source = ['הלב מזרים דם בגוף.', 'העור מרגיש מגע. זהו הסבר לימודי, לא עצה רפואית.'].join('\n\n');

describe('planStudioLocal', () => {
  it('speaks only words that were in the source', () => {
    const { plan } = planStudioLocal({
      title: 'פיזיולוגיה',
      sections: source.split(/\n\s*\n/).map((text, index) => section(`s${index + 1}`, text)),
      language: 'he',
      targetDurationSec: 60,
      narration: 'system',
      mode: 'document',
      music: true,
    });
    expect(plan.language).toBe('he');
    const spoken = plan.scenes.map((scene) => scene.spokenText).join('\n');
    for (const scene of plan.scenes) {
      const fromSource = source.includes(scene.spokenText) || scene.spokenText === 'פיזיולוגיה';
      expect(fromSource).toBe(true);
    }
    expect(spoken).toContain('לא עצה רפואית');
    expect(spoken).not.toMatch(/מרפא|guaranteed|cure/i);
    expect(plan.operations).toContain('captions');
    expect(plan.operations).not.toContain('cuts');
  });

  it('fits scene lengths to the requested duration', () => {
    const { plan } = planStudioLocal({
      title: 'Coffee',
      sections: [section('s1', 'Beans are roasted. Water extracts the flavor. Pour slowly.')],
      language: 'en',
      targetDurationSec: 30,
      narration: 'none',
      mode: 'prompt',
      music: false,
    });
    const total = plan.scenes.reduce((sum, scene) => sum + scene.durationSec, 0);
    expect(total).toBeGreaterThan(25);
    expect(total).toBeLessThan(35);
    expect(plan.operations).not.toContain('music');
  });

  it('keeps a recording’s scenes inside the recording', () => {
    const { plan } = planStudioLocal({
      title: 'Recording',
      sections: [
        section('s1', 'First phrase here.', { startSec: 0.4, endSec: 2 }),
        section('s2', 'Second phrase follows.', { startSec: 2.2, endSec: 4 }),
      ],
      language: 'en',
      targetDurationSec: 90,
      narration: 'recording',
      mode: 'audio',
      music: false,
      recordingDurationSec: 5,
    });
    const total = plan.scenes.reduce((sum, scene) => sum + scene.durationSec, 0);
    expect(total).toBeGreaterThan(4.5);
    expect(total).toBeLessThan(6);
    expect(plan.scenes).toHaveLength(2);
  });
});

describe('compileStudioTimeline', () => {
  it('builds a playable timeline with Hebrew captions and no footage', () => {
    const { plan } = planStudioLocal({
      title: 'פיזיולוגיה',
      sections: [section('s1', 'הלב מזרים דם בגוף.')],
      language: 'he',
      targetDurationSec: 12,
      narration: 'none',
      mode: 'prompt',
      music: false,
    });
    const compiled = compileStudioTimeline({ plan, settings: { ...DEFAULT_GENERATION_SETTINGS, aspectRatio: '16:9' }, audience: 'תלמידים' });
    expect(compiled.timeline.videoSrc).toBe('');
    expect(compiled.timeline.direction).toBe('rtl');
    expect(compiled.timeline.width).toBe(1920);
    expect(compiled.timeline.overlays.length).toBe(plan.scenes.length);
    expect(compiled.timeline.captions.pages.length).toBeGreaterThan(0);
    expect(compiled.srt).toContain('הלב');
    expect(compiled.timeline.overlays[0]?.subtext).toBe('תלמידים');
    expect(compiled.timings.durationSec).toBeGreaterThan(0);
    StudioPlanSchema.parse(plan);
  });
});
