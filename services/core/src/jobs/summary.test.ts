import { describe, expect, it } from 'vitest';
import { buildJobSummary, excerptTail } from './summary.js';

const monologue = [
  "I'll start by exploring the workspace structure and understanding the conventions.",
  'Let me read the key convention files and template.',
  'Now let me read the template files and the features README index.',
  'I hit a snag writing 01-intent.md — permission denied on the specs folder.',
].join(' ');

describe('excerptTail', () => {
  it('keeps the end of a long stream', () => {
    const tail = excerptTail(monologue, 80);
    expect(tail.startsWith('…')).toBe(true);
    expect(tail).toMatch(/permission denied|specs folder/i);
    expect(tail).not.toMatch(/I'll start by exploring/i);
  });
});

describe('buildJobSummary', () => {
  it('prefers timeout/modelError over assistant monologue', () => {
    expect(
      buildJobSummary({
        agentId: 'spec',
        ok: false,
        cancelled: false,
        maxStepsHit: true,
        maxSteps: 100,
        modelError: 'timeout: Agent timeout',
        toolErrors: [],
        wroteSomething: false,
        empty: false,
        assistantText: monologue,
        toolResultCount: 12,
      }),
    ).toBe('timeout: Agent timeout');
  });

  it('prefers max_steps when no modelError', () => {
    expect(
      buildJobSummary({
        agentId: 'spec',
        ok: false,
        cancelled: false,
        maxStepsHit: true,
        maxSteps: 100,
        toolErrors: [],
        wroteSomething: false,
        empty: false,
        assistantText: monologue,
        toolResultCount: 12,
      }),
    ).toMatch(/max_steps: Agent stopped after 100 steps/);
  });

  it('prefers tool errors over monologue', () => {
    expect(
      buildJobSummary({
        agentId: 'coding',
        ok: false,
        cancelled: false,
        maxStepsHit: false,
        maxSteps: 8,
        toolErrors: ['write_patch: denied', 'run_tests: exit 1'],
        wroteSomething: false,
        empty: false,
        assistantText: monologue,
        toolResultCount: 2,
      }),
    ).toMatch(/^Tool errors:.*run_tests: exit 1/);
  });

  it('reports spec-without-write clearly', () => {
    expect(
      buildJobSummary({
        agentId: 'spec',
        ok: false,
        cancelled: false,
        maxStepsHit: false,
        maxSteps: 100,
        toolErrors: [],
        wroteSomething: false,
        empty: false,
        assistantText: monologue,
        toolResultCount: 20,
      }),
    ).toMatch(/without writing any files under specs/i);
  });

  it('on success uses the tail of a long assistant stream', () => {
    const long =
      `${'Exploring files. '.repeat(120)}Created FEAT-042 under specs/features/FEAT-042-city-filter/.`;
    const summary = buildJobSummary({
      agentId: 'spec',
      ok: true,
      cancelled: false,
      maxStepsHit: false,
      maxSteps: 100,
      toolErrors: [],
      wroteSomething: true,
      empty: false,
      assistantText: long,
      toolResultCount: 20,
    });
    expect(summary).toMatch(/FEAT-042/i);
    expect(summary.startsWith('…')).toBe(true);
    expect(summary).not.toMatch(/^Exploring files/i);
  });
});
