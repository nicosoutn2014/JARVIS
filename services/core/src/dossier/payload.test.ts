import { describe, expect, it } from 'vitest';
import { extractJobPayload, leftoverAssistantText } from './payload.js';

const closeout =
  '{"status":"done","summary":"Extractor returned remito 390.","artifacts":[],"sources":[],"errors":[]}';

describe('extractJobPayload', () => {
  it('prefers SpecialistResult.data', () => {
    const payload = extractJobPayload({
      assistantText: closeout,
      specialistResult: {
        status: 'done',
        summary: 'ok',
        artifacts: [],
        sources: [],
        errors: [],
        data: { proveedor: 'ACME', numero: '390' },
      },
    });
    expect(payload).toEqual({
      kind: 'json',
      output: { proveedor: 'ACME', numero: '390' },
    });
  });

  it('keeps leftover assistant JSON after the close-out object', () => {
    const payload = extractJobPayload({
      assistantText: `{"proveedor":"ACME","total":18420.5}\n${closeout}`,
    });
    expect(payload?.kind).toBe('json');
    expect(payload?.output).toEqual({ proveedor: 'ACME', total: 18420.5 });
  });

  it('falls back to run_command stdout JSON', () => {
    const payload = extractJobPayload({
      assistantText: closeout,
      toolResults: [
        {
          name: 'run_command',
          status: 'ok',
          output: {
            argv: ['python3', 'scripts/extract_one.py', 'data/inbox/r.pdf'],
            exitCode: 0,
            stdout: '{"proveedor":"ACME","items":[{"qty":12,"unit":"TN"}]}',
            stderr: '',
          },
        },
      ],
    });
    expect(payload?.output).toEqual({
      proveedor: 'ACME',
      items: [{ qty: 12, unit: 'TN' }],
    });
  });

  it('ignores test-runner stdout that is not JSON', () => {
    expect(
      extractJobPayload({
        assistantText: closeout,
        toolResults: [
          {
            name: 'run_command',
            status: 'ok',
            output: { exitCode: 0, stdout: '  ✓ 12 tests passed\n' },
          },
        ],
      }),
    ).toBeUndefined();
  });
});

describe('leftoverAssistantText', () => {
  it('strips a trailing SpecialistResult', () => {
    expect(leftoverAssistantText(`Working…\n${closeout}`)).toBe('Working…');
  });
});
