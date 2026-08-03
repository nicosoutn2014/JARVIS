import { describe, expect, it } from 'vitest';
import { evaluateJobOutcome } from './outcome.js';

describe('job success predicate', () => {
  it('rejects empty model-error exits that used to fake Done for specs', () => {
    expect(
      evaluateJobOutcome({
        agentId: 'spec',
        isWriter: true,
        cancelled: false,
        toolErrors: [],
        maxStepsHit: false,
        modelError: 'ollama_error: fetch failed',
        assistantText: '',
        toolResults: [],
        evidenceToolCalls: 0,
      }).ok,
    ).toBe(false);
  });

  it('rejects spec jobs that never wrote under specs/', () => {
    expect(
      evaluateJobOutcome({
        agentId: 'spec',
        isWriter: true,
        cancelled: false,
        toolErrors: [],
        maxStepsHit: false,
        assistantText: 'I would create FEAT-108',
        toolResults: [{ name: 'list_files', status: 'ok' }],
        evidenceToolCalls: 1,
      }).ok,
    ).toBe(false);
  });

  it('accepts spec jobs that wrote a patch', () => {
    expect(
      evaluateJobOutcome({
        agentId: 'spec',
        isWriter: true,
        cancelled: false,
        toolErrors: [],
        maxStepsHit: false,
        assistantText: 'Created FEAT-108',
        toolResults: [{ name: 'write_patch', status: 'ok' }],
        evidenceToolCalls: 1,
        result: {
          status: 'done',
          summary: 'FEAT-108 is ready under specs/features/FEAT-108-x/.',
          artifacts: ['specs/features/FEAT-108-x/'],
          sources: [],
          errors: [],
        },
      }).ok,
    ).toBe(true);
  });
});
