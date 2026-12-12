import type { StageName } from '@vf/contracts';

/** Plain names for pipeline steps. The stored labels stay available in the technical log. */
const STAGE_WORDS: Partial<Record<StageName, string>> = {
  probe: 'Checking the file',
  normalize: 'Preparing the picture',
  analyze_visual: 'Looking at the frames',
  extract_audio: 'Separating the sound',
  transcribe: 'Writing down the speech',
  detect_silence: 'Finding the quiet parts',
  plan: 'Deciding the edit',
  validate_plan: 'Checking the edit',
  motion_assets: 'Preparing graphics',
  timeline: 'Building the timeline',
  captions: 'Placing captions',
  audio_mix: 'Mixing the sound',
  preview: 'Rendering a preview',
  quality_review: 'Reviewing the result',
  validate_render: 'Checking the preview',
  final_render: 'Rendering the final video',
  export: 'Packaging the files',
  studio_ingest: 'Reading your material',
  studio_plan: 'Shaping the scenes',
  studio_narrate: 'Preparing the voice',
  studio_compose: 'Laying out the picture',
  studio_review: 'Reviewing the picture',
  studio_render: 'Rendering the video',
};

export function stageWords(name: string, fallback: string) {
  return STAGE_WORDS[name as StageName] ?? fallback;
}

export const AI_STAGES = new Set(['plan', 'quality_review']);
