import { z } from 'zod';
import { GraphicElementSchema, GraphicSchema } from './graphics';

const NudgeSchema = z.object({
  elementId: z.string().max(32),
  x: z.number().nullable(),
  y: z.number().nullable(),
  /** Multiplier for the element's width and height. Null leaves the size. */
  scale: z.number().nullable(),
});

export const RepairOpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('updateGraphic'), graphicId: z.string().max(32), graphic: GraphicSchema }),
  z.object({
    op: z.literal('updateElements'),
    graphicId: z.string().max(32),
    elements: z.array(GraphicElementSchema).max(48),
  }),
  z.object({ op: z.literal('replaceGraphic'), graphicId: z.string().max(32), graphic: GraphicSchema }),
  z.object({ op: z.literal('addGraphic'), graphic: GraphicSchema }),
  z.object({ op: z.literal('removeGraphic'), graphicId: z.string().max(32) }),
  z.object({ op: z.literal('adjustTiming'), graphicId: z.string().max(32), start: z.number(), end: z.number() }),
  z.object({
    op: z.literal('adjustLayout'),
    graphicId: z.string().max(32),
    background: z.enum(['transparent', 'dim', 'solid']).nullable(),
    nudges: z.array(NudgeSchema).max(48),
  }),
  z.object({
    op: z.literal('correctCaption'),
    startWord: z.number().int().nonnegative(),
    endWord: z.number().int().nonnegative(),
    text: z.array(z.string().max(80)).min(1).max(6),
    confidence: z.enum(['high', 'uncertain']),
    reason: z.string().max(160),
  }),
]);
export type RepairOp = z.infer<typeof RepairOpSchema>;

/** A local change to an existing plan. It is not a new plan. */
export const RepairPatchSchema = z.object({
  summary: z.string().max(400),
  operations: z.array(RepairOpSchema).min(1).max(8),
});
export type RepairPatch = z.infer<typeof RepairPatchSchema>;

/**
 * Flat operation sent to the model. Strict structured output rejects a discriminated union (`oneOf`),
 * so unused fields are null and the patch is narrowed before it is applied.
 */
export const RepairOpWireSchema = z.object({
  op: z.enum(['updateGraphic', 'updateElements', 'replaceGraphic', 'addGraphic', 'removeGraphic', 'adjustTiming', 'adjustLayout', 'correctCaption']),
  graphicId: z.string().nullable(),
  graphic: GraphicSchema.nullable(),
  elements: z.array(GraphicElementSchema).nullable(),
  start: z.number().nullable(),
  end: z.number().nullable(),
  background: z.enum(['transparent', 'dim', 'solid']).nullable(),
  nudges: z.array(NudgeSchema).nullable(),
  startWord: z.number().int().nullable(),
  endWord: z.number().int().nullable(),
  text: z.array(z.string()).nullable(),
  confidence: z.enum(['high', 'uncertain']).nullable(),
  reason: z.string().nullable(),
});
export type RepairOpWire = z.infer<typeof RepairOpWireSchema>;

export const RepairPatchWireSchema = z.object({
  summary: z.string(),
  operations: z.array(RepairOpWireSchema),
});
export type RepairPatchWire = z.infer<typeof RepairPatchWireSchema>;
