import { describe, expect, it } from 'vitest';
import { evaluateJobOutcome } from './outcome.js';

describe('evaluateJobOutcome', () => {
  it('rejects coding jobs that only listed files', () => {
    const out = evaluateJobOutcome({
      agentId: 'coding',
      isWriter: true,
      cancelled: false,
      toolErrors: [],
      maxStepsHit: false,
      assistantText: '{"name":"list_files","arguments":{"path":"specs/features/"}}',
      toolResults: [{ name: 'list_files', status: 'ok' }],
      evidenceToolCalls: 1,
    });
    expect(out.ok).toBe(false);
    expect(out.reason).toMatch(/without changing anything/i);
  });

  it('accepts coding jobs that wrote a patch', () => {
    expect(
      evaluateJobOutcome({
        agentId: 'coding',
        isWriter: true,
        cancelled: false,
        toolErrors: [],
        maxStepsHit: false,
        assistantText: 'Renamed the folder.',
        toolResults: [{ name: 'write_patch', status: 'ok' }],
        evidenceToolCalls: 1,
        result: {
          status: 'done',
          summary: 'Renamed FEAT-115 to FEAT-109.',
          artifacts: ['specs/features/FEAT-109-city/'],
          sources: [],
          errors: [],
        },
      }).ok,
    ).toBe(true);
  });

  it('accepts spec that wrote even if later tool errors exist', () => {
    const out = evaluateJobOutcome({
      agentId: 'spec',
      isWriter: true,
      cancelled: false,
      toolErrors: ['search_text: Path is not a directory'],
      maxStepsHit: false,
      assistantText: 'Created FEAT-109',
      toolResults: [
        { name: 'write_patch', status: 'ok' },
        { name: 'search_text', status: 'error' },
      ],
      evidenceToolCalls: 2,
      verify: { ok: true, detail: 'Verified specs/features/FEAT-109-x (4 spec files).' },
      result: {
        status: 'done',
        summary: 'FEAT-109 ready.',
        artifacts: ['specs/features/FEAT-109-x/'],
        sources: [],
        errors: [],
      },
    });
    expect(out.ok).toBe(true);
    expect(out.summary).toMatch(/FEAT-109/);
  });

  it('fails spec when filesystem verify fails', () => {
    const out = evaluateJobOutcome({
      agentId: 'spec',
      isWriter: true,
      cancelled: false,
      toolErrors: [],
      maxStepsHit: false,
      assistantText: 'Done',
      toolResults: [{ name: 'write_patch', status: 'ok' }],
      evidenceToolCalls: 1,
      verify: { ok: false, detail: 'Spec folder missing: specs/features/FEAT-1' },
    });
    expect(out.ok).toBe(false);
    expect(out.reason).toMatch(/missing/i);
  });

  it('trusts web structured done without FS verify', () => {
    const out = evaluateJobOutcome({
      agentId: 'web',
      isWriter: false,
      cancelled: false,
      toolErrors: [],
      maxStepsHit: false,
      assistantText: '{"status":"done","summary":"Found the docs.","artifacts":[],"sources":["https://example.com"],"errors":[]}',
      toolResults: [{ name: 'browser_session', status: 'ok' }],
      evidenceToolCalls: 1,
      result: {
        status: 'done',
        summary: 'Found the docs.',
        artifacts: [],
        sources: ['https://example.com'],
        errors: [],
      },
    });
    expect(out.ok).toBe(true);
    expect(out.summary).toBe('Found the docs.');
  });

  it('fails when specialist reports status=failed', () => {
    const out = evaluateJobOutcome({
      agentId: 'web',
      isWriter: false,
      cancelled: false,
      toolErrors: [],
      maxStepsHit: false,
      assistantText: '...',
      toolResults: [{ name: 'browser_session', status: 'ok' }],
      evidenceToolCalls: 1,
      result: {
        status: 'failed',
        summary: 'Page blocked.',
        artifacts: [],
        sources: [],
        errors: ['http_403'],
      },
    });
    expect(out.ok).toBe(false);
    expect(out.reason).toMatch(/http_403|Page blocked/);
  });
});
