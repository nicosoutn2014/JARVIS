import { TaskPlanSchema, type TaskPlan } from '@jarvis/contracts';
import type { ModelProfile } from '@jarvis/contracts';
import type { ModelProvider } from '@jarvis/model-gateway';
import { listDelegatableAgents } from './registry.js';

export interface Planner {
  plan(goal: string, signal: AbortSignal): Promise<TaskPlan>;
}

export interface LlmPlannerOptions {
  provider: ModelProvider;
  profile: ModelProfile;
}

/**
 * Ask the model for a single JSON plan object. No tools — planning must not
 * mutate the project. Invalid JSON / schema failures throw so the harness can
 * surface them without inventing a plan.
 */
export function createLlmPlanner(options: LlmPlannerOptions): Planner {
  return {
    async plan(goal: string, signal: AbortSignal): Promise<TaskPlan> {
      const agents = listDelegatableAgents()
        .map((a) => `- ${a.id}: ${a.purpose} (tools: ${a.allowedTools.join(', ')})`)
        .join('\n');

      const system = `You are the Jarvis planner. Reply with ONE JSON object only (no markdown fences, no commentary) matching:
{"goal":string,"assumptions":string[],"steps":[{"id":string,"title":string,"detail"?:string}],"selectedAgent":string,"requestedTools":string[],"risk":"low"|"medium"|"high","successCriteria":string[]}

Rules:
- selectedAgent must be one of: coding, architecture, documentation, discovery, stats
- requestedTools must be a subset of that agent's allowed tools
- steps are a user-visible timeline (3–6 short titles), not chain-of-thought
- Prefer architecture for analysis-only, documentation for docs, coding for code changes,
  discovery for brain/knowledge questions, stats for metrics/git/log counts
- Keep risk honest: writes/commands => medium or high

successCriteria must be machine-checkable. Use ONLY these forms, and include at
least one of them:
- "file_exists:<project-relative path>"
- "file_contains:<project-relative path>:<substring>"
- "tool_used:<tool name>"          (proves the agent actually inspected something)
- "no_tool_errors"

Prose criteria like "the tests pass" or "validation was added" cannot be
verified and will be reported as unverifiable, which prevents the task from
passing. For an analysis-only task, a good criterion is "tool_used:read_file"
plus "no_tool_errors".

Available agents:
${agents}`;

      let text = '';
      for await (const event of options.provider.chat(
        {
          profileId: options.profile.id,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: goal },
          ],
          tools: [],
          timeoutMs: Math.min(options.profile.timeoutMs, 60_000),
        },
        options.profile,
        { signal },
      )) {
        if (event.type === 'text.delta') text += event.text;
        if (event.type === 'error') {
          throw new Error(`planner_model_error: ${event.message}`);
        }
      }

      return parsePlanJson(text);
    },
  };
}

/** Fixed plan for deterministic tests. */
export function createFixedPlanner(plan: TaskPlan): Planner {
  const fixed = TaskPlanSchema.parse(plan);
  return {
    plan: () => Promise.resolve(fixed),
  };
}

export function parsePlanJson(raw: string): TaskPlan {
  const trimmed = raw.trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fence?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('planner_schema_failure: no JSON object in model output');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate.slice(start, end + 1));
  } catch (err: unknown) {
    throw new Error(
      `planner_schema_failure: ${err instanceof Error ? err.message : 'invalid JSON'}`,
    );
  }
  const plan = TaskPlanSchema.safeParse(parsed);
  if (!plan.success) {
    throw new Error(`planner_schema_failure: ${plan.error.message}`);
  }

  const allowed = new Set(listDelegatableAgents().map((a) => a.id));
  if (!allowed.has(plan.data.selectedAgent)) {
    throw new Error(`planner_schema_failure: unknown agent ${plan.data.selectedAgent}`);
  }
  return plan.data;
}
