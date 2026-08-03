import { z } from 'zod';

/**
 * Declarative agent identity for the harness (Prompt 4).
 * System prompt body lives in agents/<id>/system.md — not inline here.
 */
export const AgentDefinitionSchema = z.object({
  id: z.string().min(1),
  purpose: z.string().min(1),
  modelProfileId: z.string().min(1),
  /** Tools this agent may invoke. Enforced in invokeTool, not only advertised. */
  allowedTools: z.array(z.string().min(1)).min(1),
  maxSteps: z.number().int().positive().max(100).default(8),
  timeoutMs: z.number().int().positive().default(180_000),
  /**
   * Optional JSON Schema description of the agent's final structured output.
   * Free-form agents omit this.
   */
  outputSchema: z.record(z.string(), z.unknown()).optional(),
});

export const PlanStepSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  detail: z.string().optional(),
});

export const TaskRiskSchema = z.enum(['low', 'medium', 'high']);

/**
 * Structured planner output. Shown to the user without private chain-of-thought.
 */
export const TaskPlanSchema = z.object({
  goal: z.string().min(1),
  assumptions: z.array(z.string()).default([]),
  steps: z.array(PlanStepSchema).min(1),
  selectedAgent: z.string().min(1),
  requestedTools: z.array(z.string().min(1)).default([]),
  risk: TaskRiskSchema.default('low'),
  successCriteria: z.array(z.string().min(1)).min(1),
});

/**
 * Outcome of one success criterion.
 *
 * `unverifiable` exists because the alternative is worse: a criterion the
 * harness cannot check against the filesystem or tool evidence used to be
 * matched against the agent's own prose, which let an agent pass by claiming
 * success. Confirming that the model said something is not evidence that the
 * work happened, so it is never reported as `met`.
 */
export const CriterionStatusSchema = z.enum(['met', 'unmet', 'unverifiable']);

export const CriterionResultSchema = z.object({
  criterion: z.string().min(1),
  status: CriterionStatusSchema,
  evidence: z.string().optional(),
});

/**
 * `passed` requires every criterion to be objectively `met`.
 * `unverified` means nothing failed but nothing could be proven either — the
 * honest middle state, and not something to render as success.
 */
export const VerificationOutcomeSchema = z.enum(['passed', 'failed', 'unverified']);

export const VerificationResultSchema = z.object({
  outcome: VerificationOutcomeSchema,
  criteria: z.array(CriterionResultSchema),
  summary: z.string().min(1),
});

export const HarnessRunStatusSchema = z.enum([
  'planned',
  'running',
  'verified',
  'failed',
  'cancelled',
  'partial',
]);

export type AgentDefinition = z.infer<typeof AgentDefinitionSchema>;
export type PlanStep = z.infer<typeof PlanStepSchema>;
export type TaskRisk = z.infer<typeof TaskRiskSchema>;
export type TaskPlan = z.infer<typeof TaskPlanSchema>;
export type CriterionStatus = z.infer<typeof CriterionStatusSchema>;
export type CriterionResult = z.infer<typeof CriterionResultSchema>;
export type VerificationOutcome = z.infer<typeof VerificationOutcomeSchema>;
export type VerificationResult = z.infer<typeof VerificationResultSchema>;
export type HarnessRunStatus = z.infer<typeof HarnessRunStatusSchema>;
