import { describe, expect, it } from 'vitest';
import {
  AuditEntrySchema,
  JarvisEventSchema,
  PermissionReceiptSchema,
  PermissionRequestSchema,
  ProjectSchema,
  ResultPanelSchema,
  SessionSchema,
  ToolCallSchema,
  ToolResultSchema,
} from './index.js';

const uuid = '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f';
const now = '2026-07-30T12:00:00.000Z';

describe('ProjectSchema', () => {
  const valid = {
    id: uuid,
    displayName: 'clicknchef-workspace',
    rootPath: '/Users/nicolasmico/Laburo/clicknchef-workspace',
    selectedAt: now,
  };

  it('accepts a canonical absolute project', () => {
    expect(ProjectSchema.parse(valid)).toMatchObject(valid);
  });

  it('rejects relative root paths', () => {
    expect(ProjectSchema.safeParse({ ...valid, rootPath: 'Laburo/x' }).success).toBe(false);
  });

  it('rejects traversal in root path', () => {
    expect(ProjectSchema.safeParse({ ...valid, rootPath: '/a/../etc' }).success).toBe(false);
  });

  it('rejects absolute or traversing brain paths', () => {
    expect(ProjectSchema.safeParse({ ...valid, brainPath: '/etc' }).success).toBe(false);
    expect(ProjectSchema.safeParse({ ...valid, brainPath: '../vault' }).success).toBe(false);
    expect(ProjectSchema.safeParse({ ...valid, brainPath: 'docs/brain' }).success).toBe(true);
  });
});

describe('SessionSchema', () => {
  it('accepts an active session', () => {
    const session = { id: uuid, projectId: uuid, startedAt: now, status: 'active' };
    expect(SessionSchema.parse(session).status).toBe('active');
  });

  it('rejects unknown status', () => {
    const session = { id: uuid, projectId: uuid, startedAt: now, status: 'paused' };
    expect(SessionSchema.safeParse(session).success).toBe(false);
  });
});

describe('PermissionRequestSchema', () => {
  const valid = {
    id: uuid,
    sessionId: uuid,
    projectId: uuid,
    actionSummary: 'Run pnpm test',
    scope: ['exec:pnpm test'],
    level: 1,
    reversible: true,
    expiresAt: 'session-end',
    status: 'pending',
    requestedAt: now,
  };

  it('accepts a valid request and defaults affected to []', () => {
    expect(PermissionRequestSchema.parse(valid).affected).toEqual([]);
  });

  it('rejects an empty scope', () => {
    expect(PermissionRequestSchema.safeParse({ ...valid, scope: [] }).success).toBe(false);
  });

  it('rejects out-of-range levels', () => {
    expect(PermissionRequestSchema.safeParse({ ...valid, level: 5 }).success).toBe(false);
  });
});

describe('PermissionReceiptSchema', () => {
  it('only accepts user approval', () => {
    const receipt = {
      id: uuid,
      requestId: uuid,
      sessionId: uuid,
      projectId: uuid,
      scope: ['write:src/**'],
      expiresAt: 'session-end',
      approvedBy: 'user',
      createdAt: now,
    };
    expect(PermissionReceiptSchema.parse(receipt).approvedBy).toBe('user');
    expect(PermissionReceiptSchema.safeParse({ ...receipt, approvedBy: 'jarvis' }).success).toBe(
      false,
    );
  });
});

describe('Tool schemas', () => {
  it('accepts a tool call and result pair', () => {
    const call = {
      id: uuid,
      sessionId: uuid,
      toolName: 'read_file',
      input: { path: 'a' },
      requestedAt: now,
    };
    expect(ToolCallSchema.parse(call).toolName).toBe('read_file');

    const result = { toolCallId: uuid, status: 'ok', output: 'x', durationMs: 12 };
    expect(ToolResultSchema.parse(result).truncated).toBe(false);
  });

  it('rejects negative durations', () => {
    const result = { toolCallId: uuid, status: 'ok', durationMs: -1 };
    expect(ToolResultSchema.safeParse(result).success).toBe(false);
  });
});

describe('AuditEntrySchema', () => {
  it('accepts a redacted entry', () => {
    const entry = {
      id: uuid,
      timestamp: now,
      actor: 'system',
      category: 'security',
      summary: 'Blocked path traversal attempt',
      redacted: true,
    };
    expect(AuditEntrySchema.parse(entry).redacted).toBe(true);
  });
});

describe('JarvisEventSchema', () => {
  it('discriminates event types', () => {
    const event = {
      type: 'audit.logged',
      entry: {
        id: uuid,
        timestamp: now,
        actor: 'system',
        category: 'session',
        summary: 'Session started',
      },
    };
    const parsed = JarvisEventSchema.parse(event);
    expect(parsed.type).toBe('audit.logged');
  });

  it('rejects unknown event types', () => {
    expect(JarvisEventSchema.safeParse({ type: 'model.dreamed' }).success).toBe(false);
  });

  it('accepts agent.delegated and agent.completed', () => {
    expect(
      JarvisEventSchema.parse({
        type: 'agent.delegated',
        agentId: 'discovery',
        goal: 'Find auth notes',
      }).type,
    ).toBe('agent.delegated');
    expect(
      JarvisEventSchema.parse({
        type: 'agent.completed',
        agentId: 'discovery',
        ok: true,
        summary: 'Two notes on auth.',
      }).type,
    ).toBe('agent.completed');
  });

  it('accepts project.ready with playbook summary', () => {
    expect(
      JarvisEventSchema.parse({
        type: 'project.ready',
        projectId: uuid,
        displayName: 'clicknchef-workspace',
        playbook: { briefPath: 'AGENTS.md', workflowCount: 5, cache: 'hit' },
      }).type,
    ).toBe('project.ready');
  });

  it('accepts job.completed', () => {
    expect(
      JarvisEventSchema.parse({
        type: 'job.completed',
        job: {
          id: uuid,
          agentId: 'discovery',
          goal: 'Find cancellation policy',
          projectId: uuid,
          status: 'done',
          ok: true,
          summary: '48h window',
          createdAt: now,
          updatedAt: now,
        },
      }).type,
    ).toBe('job.completed');
  });

  it('accepts voice.state and voice.transcript', () => {
    expect(JarvisEventSchema.parse({ type: 'voice.state', state: 'listening' }).type).toBe(
      'voice.state',
    );
    expect(
      JarvisEventSchema.parse({
        type: 'voice.transcript',
        utterance: {
          text: 'What is this project?',
          language: 'en',
          followUp: false,
          timings: { sttMs: 12 },
        },
      }).type,
    ).toBe('voice.transcript');
  });

  it('accepts result.panel and result.panel.clear', () => {
    expect(
      JarvisEventSchema.parse({
        type: 'result.panel',
        panel: {
          kind: 'table',
          title: 'Sample',
          columns: ['A'],
          rows: [['1']],
        },
      }).type,
    ).toBe('result.panel');
    expect(JarvisEventSchema.parse({ type: 'result.panel.clear' }).type).toBe(
      'result.panel.clear',
    );
  });
});

describe('ResultPanelSchema', () => {
  it('requires matching columns/rows for tables', () => {
    expect(
      ResultPanelSchema.safeParse({
        kind: 'table',
        title: 'T',
        columns: ['A', 'B'],
        rows: [['1']],
      }).success,
    ).toBe(false);
    expect(
      ResultPanelSchema.safeParse({
        kind: 'markdown',
        title: 'Note',
        body: 'Hello',
      }).success,
    ).toBe(true);
  });

  it('accepts diagram and mockup panels', () => {
    expect(
      ResultPanelSchema.safeParse({
        kind: 'diagram',
        title: 'Flow',
        source: 'flowchart TD\n  A-->B',
      }).success,
    ).toBe(true);
    expect(
      ResultPanelSchema.safeParse({
        kind: 'diagram',
        title: 'Flow',
      }).success,
    ).toBe(false);
    expect(
      ResultPanelSchema.safeParse({
        kind: 'mockup',
        title: 'Review screen',
        html: '<div class="phone">Hi</div>',
      }).success,
    ).toBe(true);
    expect(
      ResultPanelSchema.safeParse({
        kind: 'mockup',
        title: 'Review screen',
      }).success,
    ).toBe(false);
  });
});
