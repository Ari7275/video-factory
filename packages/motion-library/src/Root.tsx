import { Composition, type CalculateMetadataFunction } from 'remotion';
import type { Timeline } from '@vf/contracts';
import { COMPOSITION_ID, VideoFactoryComposition } from './composition';

const calculateMetadata: CalculateMetadataFunction<Timeline> = ({ props }) => ({
  durationInFrames: props.durationInFrames,
  width: props.width,
  height: props.height,
  fps: props.fps,
});

const EMPTY: Timeline = {
  version: 2,
  fps: 30,
  width: 1080,
  height: 1920,
  durationInFrames: 90,
  aspectRatio: '9:16',
  language: 'en',
  direction: 'ltr',
  style: 'educational',
  intensity: 'balanced',
  colorGrade: 'none',
  styleLook: false,
  title: 'Preview',
  videoSrc: '',
  sourceWidth: 1080,
  sourceHeight: 1920,
  fit: 'cover',
  focusX: 0.5,
  focusY: 0.5,
  cuts: [],
  zooms: [],
  drift: false,
  overlays: [],
  graphics: [],
  layout: 'single',
  transition: { style: 'none', fadeInOut: false },
  soundEffects: [],
  captions: { enabled: false, pages: [] },
  showProgressBar: false,
};

export function RemotionRoot() {
  return (
    <Composition
      id={COMPOSITION_ID}
      component={VideoFactoryComposition}
      durationInFrames={EMPTY.durationInFrames}
      fps={EMPTY.fps}
      width={EMPTY.width}
      height={EMPTY.height}
      defaultProps={EMPTY}
      calculateMetadata={calculateMetadata}
    />
  );
}
