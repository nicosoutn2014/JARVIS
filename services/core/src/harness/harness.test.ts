import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ProjectSchema, SessionSchema, TaskPlanSchema } from '@jarvis/contracts';
import { MockProvider, getProfile } from '@jarvis/model-gateway';
import { createPermissionEngine } from '@jarvis/permissions';
import { canonicalizeRoot } from '@jarvis/project-sandbox';
import { afterEach, describe, expect, it } from 'vitest';
import { createCoreStore } from '../store.js';
import { invokeTool } from '../tools/registry.js';
import { resolveAllowedTools } from './executor.js';
import { createFixedPlanner, parsePlanJson } from './planner.js';
import { getAgentDefinition, listAgentDefinitions } from './registry.js';
import { runTask } from './run-task.js';
import { verifyPlan, type ExecutionEvidence } from './verifier.js';

async function tempProject(): Promise<{
  root: string;
  store: ReturnType<typeof createCoreStore>;
  project: ReturnType<typeof ProjectSchema.parse>;
  sessionId: string;
}> {
  const dir = await mkdtemp(path.join(tmpdir(), 'jarvis-harness-'));
  await writeFile(path.join(dir, 'README.md'), '# Fixture\npermissions matter\n', 'utf8');
  const root = await canonicalizeRoot(dir);
  const project = ProjectSchema.parse({
    id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
    displayName: 'fixture',
    rootPath: root,
    selectedAt: new Date().toISOString(),
  });
  const session = SessionSchema.parse({
    id: '5a8e4b2f-0c3d-5f6a-9b7e-2d3c4b5e6f70',
    projectId: project.id,
    startedAt: new Date().toISOString(),
    status: 'active',
  });
  const store = createCoreStore();
  store.setProject(project, session);
  return { root, store, project, sessionId: session.id };
}

afterEach(() => {
  // tmp dirs cleaned by the OS
});

describe('agent registry', () => {
  it('registers jarvis plus specialists with allowlists', () => {
    const ids = listAgentDefinitions()
      .map((a) => a.id)
      .sort();
    expect(ids).toEqual([
      'architecture',
      'coding',
      'discovery',
      'documentation',
      'jarvis',
      'spec',
      'stats',
      'web',
    ]);
    expect(getAgentDefinition('architecture').allowedTools).not.toContain('write_patch');
    expect(getAgentDefinition('architecture').allowedTools).not.toContain('run_command');
    expect(getAgentDefinition('jarvis').allowedTools).toContain('delegate');
    // Jarvis carries the brain tools for in-turn companion dig-ins; only the
    // write tools stay off its allowlist.
    expect(getAgentDefinition('jarvis').allowedTools).toContain('brain_search');
    expect(getAgentDefinition('jarvis').allowedTools).not.toContain('write_patch');
    expect(getAgentDefinition('discovery').allowedTools).toContain('brain_search');
    expect(getAgentDefinition('coding').allowedTools).not.toContain('delegate');
  });
});

describe('parsePlanJson', () => {
  it('rejects unknown agents and invalid JSON', () => {
    expect(() => parsePlanJson('not json')).toThrow(/planner_schema_failure/);
    expect(() =>
      parsePlanJson(
        JSON.stringify({
          goal: 'x',
          assumptions: [],
          steps: [{ id: '1', title: 'a' }],
          selectedAgent: 'hacker',
          requestedTools: [],
          risk: 'low',
          successCriteria: ['no_tool_errors'],
        }),
      ),
    ).toThrow(/unknown agent/);
  });
});

describe('resolveAllowedTools', () => {
  it('intersects plan requests with agent allowlist', () => {
    const agent = getAgentDefinition('architecture');
    const plan = TaskPlanSchema.parse({
      goal: 'g',
      steps: [{ id: '1', title: 't' }],
      selectedAgent: 'architecture',
      requestedTools: ['list_files', 'write_patch', 'run_command'],
      successCriteria: ['no_tool_errors'],
    });
    const allowed = resolveAllowedTools(agent, plan);
    expect([...allowed].sort()).toEqual(['list_files']);
  });
});

describe('invokeTool allowlist', () => {
  it('denies tools outside the active allowlist even if registered', async () => {
    const { store, project, sessionId } = await tempProject();
    const result = await invokeTool({
      toolName: 'write_patch',
      input: { path: 'x.md', create: true, content: 'nope' },
      project,
      sessionId,
      store,
      allowedTools: ['list_files', 'read_file', 'search_text'],
    });
    expect(result.result.status).toBe('denied');
    expect(result.result.error).toMatch(/not allowed/);
  });
});

describe('verifier', () => {
  it('checks file_exists and assistant_mentions', async () => {
    const { root } = await tempProject();
    const plan = TaskPlanSchema.parse({
      goal: 'check readme',
      steps: [{ id: '1', title: 'read' }],
      selectedAgent: 'architecture',
      successCriteria: ['file_exists:README.md', 'tool_used:read_file'],
    });
    const evidence: ExecutionEvidence = {
      assistantText: 'I reviewed permissions in the docs.',
      toolNames: ['read_file'],
      toolResults: [{ name: 'read_file', status: 'ok' }],
      toolErrors: [],
      deniedTools: [],
      cancelled: false,
      stepsCompleted: 1,
      maxStepsHit: false,
    };
    const result = await verifyPlan(root, plan, evidence);
    expect(result.outcome).toBe('passed');
    expect(result.criteria.every((c) => c.status === 'met')).toBe(true);
  });

  // Regression: prose criteria used to be matched against the agent's own
  // output, so an agent that did nothing but claim success verified clean.
  it("never passes on the agent's own claims", async () => {
    const { root } = await tempProject();
    const plan = TaskPlanSchema.parse({
      goal: 'Add validation and make the tests pass',
      steps: [{ id: '1', title: 'work' }],
      selectedAgent: 'coding',
      successCriteria: ['the tests pass', 'validation was added'],
    });
    const evidence: ExecutionEvidence = {
      assistantText: 'Done. Validation was added and the tests pass.',
      toolNames: [],
      toolResults: [],
      toolErrors: [],
      deniedTools: [],
      cancelled: false,
      stepsCompleted: 0,
      maxStepsHit: false,
    };
    const result = await verifyPlan(root, plan, evidence);
    expect(result.outcome).toBe('unverified');
    expect(result.criteria.every((c) => c.status === 'unverifiable')).toBe(true);
  });

  it('reports assistant_mentions as unverifiable even when mentioned', async () => {
    const { root } = await tempProject();
    const plan = TaskPlanSchema.parse({
      goal: 'Talk about permissions',
      steps: [{ id: '1', title: 'talk' }],
      selectedAgent: 'architecture',
      successCriteria: ['assistant_mentions:permissions'],
    });
    const evidence: ExecutionEvidence = {
      assistantText: 'I reviewed permissions.',
      toolNames: ['read_file'],
      toolResults: [{ name: 'read_file', status: 'ok' }],
      toolErrors: [],
      deniedTools: [],
      cancelled: false,
      stepsCompleted: 1,
      maxStepsHit: false,
    };
    const result = await verifyPlan(root, plan, evidence);
    expect(result.outcome).toBe('unverified');
    expect(result.criteria[0]?.status).toBe('unverifiable');
  });

  it('fails when an objective criterion is unmet', async () => {
    const { root } = await tempProject();
    const plan = TaskPlanSchema.parse({
      goal: 'Create a file',
      steps: [{ id: '1', title: 'create' }],
      selectedAgent: 'coding',
      successCriteria: ['file_exists:nope.txt'],
    });
    const evidence: ExecutionEvidence = {
      assistantText: 'I created nope.txt.',
      toolNames: ['write_patch'],
      toolResults: [{ name: 'write_patch', status: 'ok' }],
      toolErrors: [],
      deniedTools: [],
      cancelled: false,
      stepsCompleted: 1,
      maxStepsHit: false,
    };
    const result = await verifyPlan(root, plan, evidence);
    expect(result.outcome).toBe('failed');
  });

  it('checks tool_used against recorded evidence, not prose', async () => {
    const { root } = await tempProject();
    const plan = TaskPlanSchema.parse({
      goal: 'Inspect the project',
      steps: [{ id: '1', title: 'inspect' }],
      selectedAgent: 'architecture',
      successCriteria: ['tool_used:read_file'],
    });
    const base = {
      assistantText: 'I definitely used read_file.',
      toolResults: [] as ExecutionEvidence['toolResults'],
      toolErrors: [],
      deniedTools: [],
      cancelled: false,
      stepsCompleted: 1,
      maxStepsHit: false,
    };
    const lying = await verifyPlan(root, plan, { ...base, toolNames: [] });
    expect(lying.outcome).toBe('failed');
    const honest = await verifyPlan(root, plan, { ...base, toolNames: ['read_file'] });
    expect(honest.outcome).toBe('passed');
  });

  it('uses run_tests and git_diff tool outputs as evidence', async () => {
    const { root } = await tempProject();
    const plan = TaskPlanSchema.parse({
      goal: 'Change and verify',
      steps: [{ id: '1', title: 'work' }],
      selectedAgent: 'coding',
      successCriteria: ['tests_passed', 'git_diff_has_changes'],
    });
    const failed = await verifyPlan(root, plan, {
      assistantText: 'tests pass',
      toolNames: [],
      toolResults: [],
      toolErrors: [],
      deniedTools: [],
      cancelled: false,
      stepsCompleted: 0,
      maxStepsHit: false,
    });
    expect(failed.outcome).toBe('failed');

    const passed = await verifyPlan(root, plan, {
      assistantText: '',
      toolNames: ['run_tests', 'git_diff'],
      toolResults: [
        { name: 'run_tests', status: 'ok', output: { passed: true, exitCode: 0 } },
        { name: 'git_diff', status: 'ok', output: { hasChanges: true, stdout: 'diff --git a' } },
      ],
      toolErrors: [],
      deniedTools: [],
      cancelled: false,
      stepsCompleted: 2,
      maxStepsHit: false,
    });
    expect(passed.outcome).toBe('passed');
  });
});

describe('runTask (deterministic)', () => {
  it('plans, executes, verifies with mock provider', async () => {
    const { store, project, sessionId } = await tempProject();
    const provider = new MockProvider();
    provider.enqueue({
      events: [
        {
          type: 'tool_call',
          call: { id: 't1', name: 'list_files', arguments: { path: '.', maxDepth: 1 } },
        },
      ],
    });
    provider.enqueue({
      events: [{ type: 'text.delta', text: 'Structure looks fine; permissions are tiered.' }],
    });

    const plan = TaskPlanSchema.parse({
      goal: 'Summarize top-level layout',
      assumptions: [],
      steps: [
        { id: 's1', title: 'List root' },
        { id: 's2', title: 'Summarize' },
      ],
      selectedAgent: 'architecture',
      requestedTools: ['list_files', 'read_file', 'search_text'],
      risk: 'low',
      successCriteria: ['no_tool_errors', 'tool_used:list_files'],
    });

    const events: string[] = [];
    let outcome: string | undefined;
    for await (const ev of runTask({
      goal: plan.goal,
      project,
      sessionId,
      store,
      provider,
      profile: getProfile('mock'),
      signal: AbortSignal.timeout(10_000),
      permissions: createPermissionEngine(),
      planner: createFixedPlanner(plan),
    })) {
      events.push(ev.type);
      if (ev.type === 'done') outcome = ev.outcome;
    }

    expect(events).toContain('plan.created');
    expect(events).toContain('verification.completed');
    expect(outcome).toBe('passed');
  });

  it('records context accounting on the agent audit entry', async () => {
    const { store, project, sessionId } = await tempProject();
    const provider = new MockProvider();
    provider.enqueue({
      events: [
        {
          type: 'tool_call',
          call: { id: 't1', name: 'list_files', arguments: { path: '.', maxDepth: 1 } },
        },
      ],
    });
    provider.enqueue({ events: [{ type: 'text.delta', text: 'Done.' }] });

    const plan = TaskPlanSchema.parse({
      goal: 'Summarize layout',
      assumptions: [],
      steps: [{ id: '1', title: 'List' }],
      selectedAgent: 'architecture',
      requestedTools: ['list_files'],
      risk: 'low',
      successCriteria: ['tool_used:list_files'],
    });

    const seen: string[] = [];
    for await (const ev of runTask({
      goal: plan.goal,
      project,
      sessionId,
      store,
      provider,
      profile: getProfile('mock'),
      signal: AbortSignal.timeout(10_000),
      planner: createFixedPlanner(plan),
    })) {
      seen.push(ev.type);
    }
    expect(seen).toContain('agent.completed');

    const finished = store
      .recentAudit(200)
      .find((e) => e.summary.startsWith('Agent architecture finished'));
    expect(finished).toBeDefined();
    expect(finished!.data).toMatchObject({ compactedRounds: 0 });
    expect(Number(Reflect.get(finished!.data ?? {}, 'contextChars'))).toBeGreaterThan(0);
  });

  it('replays an identical repeated read instead of invoking it twice', async () => {
    const { store, project, sessionId } = await tempProject();
    const provider = new MockProvider();
    const args = { path: '.', maxDepth: 1 };
    // Same tool, same arguments, different call ids — the shape a stuck model emits.
    provider.enqueue({
      events: [
        { type: 'tool_call', call: { id: 'a', name: 'list_files', arguments: args } },
        { type: 'tool_call', call: { id: 'b', name: 'list_files', arguments: args } },
      ],
    });
    provider.enqueue({ events: [{ type: 'text.delta', text: 'Done.' }] });

    const plan = TaskPlanSchema.parse({
      goal: 'List twice',
      assumptions: [],
      steps: [{ id: '1', title: 'List' }],
      selectedAgent: 'architecture',
      requestedTools: ['list_files'],
      risk: 'low',
      successCriteria: ['tool_used:list_files'],
    });

    let called = 0;
    for await (const ev of runTask({
      goal: plan.goal,
      project,
      sessionId,
      store,
      provider,
      profile: getProfile('mock'),
      signal: AbortSignal.timeout(10_000),
      planner: createFixedPlanner(plan),
    })) {
      if (ev.type === 'tool.called') called += 1;
    }
    expect(called).toBe(1);
  });

  it('denies a write_patch smuggled by the model under architecture', async () => {
    const { store, project, sessionId } = await tempProject();
    const provider = new MockProvider();
    provider.enqueue({
      events: [
        {
          type: 'tool_call',
          call: {
            id: 'evil',
            name: 'write_patch',
            arguments: { path: 'evil.md', create: true, content: 'x' },
          },
        },
      ],
    });
    provider.enqueue({
      events: [{ type: 'text.delta', text: 'I could not write.' }],
    });

    const plan = TaskPlanSchema.parse({
      goal: 'Analyze only',
      steps: [{ id: '1', title: 'Attempt' }],
      selectedAgent: 'architecture',
      requestedTools: ['list_files', 'read_file', 'search_text'],
      risk: 'low',
      successCriteria: ['no_tool_errors'],
    });

    let verificationOutcome: string | undefined;
    for await (const ev of runTask({
      goal: plan.goal,
      project,
      sessionId,
      store,
      provider,
      profile: getProfile('mock'),
      signal: AbortSignal.timeout(10_000),
      planner: createFixedPlanner(plan),
    })) {
      if (ev.type === 'tool.completed') {
        expect(ev.result.status).toBe('denied');
      }
      if (ev.type === 'verification.completed') {
        verificationOutcome = ev.result.outcome;
      }
    }
    expect(verificationOutcome).not.toBe('passed');
  });

  it('stops when maxSteps is hit', async () => {
    const { store, project, sessionId } = await tempProject();
    const provider = new MockProvider();
    for (let i = 0; i < 12; i++) {
      provider.enqueue({
        events: [
          {
            type: 'tool_call',
            call: {
              id: `loop-${String(i)}`,
              name: 'list_files',
              arguments: { path: '.', maxDepth: 0 },
            },
          },
        ],
      });
    }

    const plan = TaskPlanSchema.parse({
      goal: 'Loop',
      steps: [{ id: '1', title: 'Loop' }],
      selectedAgent: 'architecture',
      requestedTools: ['list_files'],
      risk: 'low',
      successCriteria: ['no_tool_errors'],
    });

    const types: string[] = [];
    let sawMaxSteps = false;
    for await (const ev of runTask({
      goal: plan.goal,
      project,
      sessionId,
      store,
      provider,
      profile: getProfile('mock'),
      signal: AbortSignal.timeout(15_000),
      planner: createFixedPlanner(plan),
    })) {
      types.push(ev.type);
      if (ev.type === 'error' && ev.code === 'max_steps') sawMaxSteps = true;
    }
    expect(sawMaxSteps).toBe(true);
    expect(types).toContain('error');
  });
});
