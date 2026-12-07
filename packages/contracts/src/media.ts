import { z } from 'zod';

export const MediaProbeSchema = z.object({
  formatName: z.string(),
  durationSec: z.number(),
  sizeBytes: z.number(),
  bitRate: z.number().nullable(),
  video: z
    .object({
      codec: z.string(),
      width: z.number(),
      height: z.number(),
      /** Display dimensions after applying rotation metadata. */
      displayWidth: z.number(),
      displayHeight: z.number(),
      rotation: z.number(),
      fps: z.number(),
      pixelFormat: z.string().nullable(),
      frameCount: z.number().nullable(),
    })
    .nullable(),
  audio: z
    .object({
      codec: z.string(),
      sampleRate: z.number(),
      channels: z.number(),
    })
    .nullable(),
});
export type MediaProbe = z.infer<typeof MediaProbeSchema>;

export const SilenceIntervalSchema = z.object({
  start: z.number(),
  end: z.number(),
});
export type SilenceInterval = z.infer<typeof SilenceIntervalSchema>;

/** Content-agnostic visual summary given to the planner: scene changes and sampled frames. */
export const VisualAnalysisSchema = z.object({
  sceneChanges: z.array(z.number()),
  /** Times of the frames in the contact sheet, in reading order (left→right, top→bottom). */
  frameTimes: z.array(z.number()),
  columns: z.number().int(),
  /** Rough editing pace of the source, from the scene-change rate. */
  pace: z.enum(['static', 'slow', 'medium', 'fast']),
});
export type VisualAnalysis = z.infer<typeof VisualAnalysisSchema>;

export const SUPPORTED_UPLOAD_EXTENSIONS = ['.mp4', '.mov', '.m4v', '.webm', '.mkv'] as const;
