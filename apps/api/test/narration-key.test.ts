import { describe, expect, it } from 'vitest';
import { narrationKey } from '../src/pipeline/studio-run';

const plan = {
  language: 'en' as const,
  scenes: [
    { id: 's1', spokenText: 'Gravity switches off.', durationSec: 7.5 },
    { id: 's2', spokenText: 'Water starts to drift.', durationSec: 7.6 },
  ],
};

describe('narrationKey', () => {
  it('ignores everything the voice does not read, so a re-render keeps the recorded voice', () => {
    const edited = { ...plan, title: 'Another title', graphics: [{ id: 's1' }], scenes: plan.scenes.map((s) => ({ ...s, durationSec: s.durationSec + 2 })) };
    expect(narrationKey(edited as never, 'system')).toEqual(narrationKey(plan as never, 'system'));
  });

  it('changes when the spoken words change', () => {
    const reworded = { ...plan, scenes: [{ ...plan.scenes[0]!, spokenText: 'Gravity turns off.' }, plan.scenes[1]!] };
    expect(narrationKey(reworded as never, 'system')).not.toEqual(narrationKey(plan as never, 'system'));
  });

  it('keeps planned durations when there is no synthesized voice', () => {
    const longer = { ...plan, scenes: plan.scenes.map((s) => ({ ...s, durationSec: s.durationSec + 2 })) };
    expect(narrationKey(longer as never, 'none')).not.toEqual(narrationKey(plan as never, 'none'));
  });
});
