import { z } from 'zod';

export const BrainNodeStatusSchema = z.enum(['normal', 'orphan', 'broken']);

export const BrainNodeSchema = z.object({
  id: z.string().min(1),
  path: z.string().min(1),
  title: z.string().min(1),
  tags: z.array(z.string()),
  aliases: z.array(z.string()).default([]),
  headings: z.array(z.string()).default([]),
  degree: z.number().int().nonnegative(),
  updatedAt: z.string().min(1),
  status: BrainNodeStatusSchema,
});

export const BrainEdgeTypeSchema = z.enum(['wikilink', 'markdown', 'embed']);

export const BrainEdgeSchema = z.object({
  source: z.string().min(1),
  target: z.string().nullable(),
  targetRef: z.string().min(1),
  type: BrainEdgeTypeSchema,
  heading: z.string().optional(),
  weight: z.number().positive().default(1),
  broken: z.boolean().default(false),
  ambiguous: z.boolean().default(false),
});

export const BrainCandidateSchema = z.object({
  /** Project-relative directory path (POSIX separators). */
  path: z.string().min(1),
  reason: z.enum(['obsidian', 'brain_dirname', 'jarvis_config', 'markdown_dense']),
  score: z.number().nonnegative(),
  noteCount: z.number().int().nonnegative().optional(),
  hasObsidian: z.boolean().default(false),
});

export const BrainIndexStatsSchema = z.object({
  brainPath: z.string().min(1),
  noteCount: z.number().int().nonnegative(),
  edgeCount: z.number().int().nonnegative(),
  brokenLinkCount: z.number().int().nonnegative(),
  orphanCount: z.number().int().nonnegative(),
  indexedAt: z.iso.datetime(),
  indexPath: z.string().min(1),
});

export type BrainNode = z.infer<typeof BrainNodeSchema>;
export type BrainEdge = z.infer<typeof BrainEdgeSchema>;
export type BrainCandidate = z.infer<typeof BrainCandidateSchema>;
export type BrainIndexStats = z.infer<typeof BrainIndexStatsSchema>;
export type BrainNodeStatus = z.infer<typeof BrainNodeStatusSchema>;
export type BrainEdgeType = z.infer<typeof BrainEdgeTypeSchema>;
