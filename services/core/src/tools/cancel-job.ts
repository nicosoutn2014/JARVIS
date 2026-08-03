import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import { AGENT_DISPLAY_NAMES } from '../harness/registry.js';
import type { RegisteredTool } from './types.js';

export const CancelJobInputSchema = z.object({
  /** Specific job id. When omitted, cancels the active queued/running job for the project. */
  jobId: z.string().uuid().optional(),
});

export const CancelJobOutputSchema = z.object({
  cancelled: z.array(
    z.object({
      jobId: z.string().uuid(),
      agentId: z.string(),
      status: z.string(),
    }),
  ),
  summary: z.string(),
});

export const cancelJobDeclaration: ToolDeclaration = {
  name: 'cancel_job',
  description:
    'Cancel a background specialist job (queued or running). Use when the user asks to stop, cancel, or abort a delegated task. Omit jobId to cancel the current project job.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 10_000,
  maxOutputBytes: 4_000,
};

export const cancelJobTool: RegisteredTool<
  typeof CancelJobInputSchema,
  typeof CancelJobOutputSchema
> = {
  declaration: cancelJobDeclaration,
  inputSchema: CancelJobInputSchema,
  outputSchema: CancelJobOutputSchema,
  async execute(input, ctx) {
    const jobs = ctx.store.jobs;
    if (!jobs) {
      throw new Error('jobs_unavailable: job runtime not configured');
    }

    if (input.jobId) {
      const before = jobs.get(input.jobId);
      if (!before) {
        return CancelJobOutputSchema.parse({
          cancelled: [],
          summary: `No job found with id ${input.jobId}.`,
        });
      }
      if (before.status !== 'queued' && before.status !== 'running') {
        return CancelJobOutputSchema.parse({
          cancelled: [],
          summary: `Job ${input.jobId} is already ${before.status}.`,
        });
      }
      const next = jobs.cancel(input.jobId);
      if (!next) {
        return CancelJobOutputSchema.parse({
          cancelled: [],
          summary: `Could not cancel job ${input.jobId}.`,
        });
      }
      const label = AGENT_DISPLAY_NAMES[next.agentId] ?? next.agentId;
      return CancelJobOutputSchema.parse({
        cancelled: [{ jobId: next.id, agentId: next.agentId, status: next.status }],
        summary: `Cancelled ${label} job.`,
      });
    }

    const cancelled = jobs.cancelRunning(ctx.project.id);
    if (cancelled.length === 0) {
      return CancelJobOutputSchema.parse({
        cancelled: [],
        summary: 'No queued or running job to cancel for this project.',
      });
    }
    const labels = cancelled
      .map((j) => AGENT_DISPLAY_NAMES[j.agentId] ?? j.agentId)
      .join(', ');
    return CancelJobOutputSchema.parse({
      cancelled: cancelled.map((j) => ({
        jobId: j.id,
        agentId: j.agentId,
        status: j.status,
      })),
      summary: `Cancelled ${labels}.`,
    });
  },
};
