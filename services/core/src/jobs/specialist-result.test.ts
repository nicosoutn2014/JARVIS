import { describe, expect, it } from 'vitest';
import { parseSpecialistResult } from './specialist-result.js';

describe('parseSpecialistResult', () => {
  it('parses a bare JSON object', () => {
    const r = parseSpecialistResult(
      '{"status":"done","summary":"FEAT-109 ready.","artifacts":["specs/features/FEAT-109-x/"],"sources":[],"errors":[]}',
    );
    expect(r?.status).toBe('done');
    expect(r?.artifacts[0]).toMatch(/FEAT-109/);
  });

  it('parses JSON after prose and from a fence', () => {
    const r = parseSpecialistResult(
      [
        'Working…',
        '```json',
        '{"status":"failed","summary":"Could not find folder.","artifacts":[],"sources":[],"errors":["missing"]}',
        '```',
      ].join('\n'),
    );
    expect(r?.status).toBe('failed');
    expect(r?.errors).toContain('missing');
  });

  it('ignores tool-call shaped JSON', () => {
    expect(
      parseSpecialistResult('{"name":"list_files","arguments":{"path":"specs/features/"}}'),
    ).toBeUndefined();
  });

  it('keeps data and sibling extras as the reusable payload', () => {
    const withData = parseSpecialistResult(
      '{"status":"done","summary":"Extracted.","artifacts":[],"sources":[],"errors":[],"data":{"proveedor":"ACME"}}',
    );
    expect(withData?.data).toEqual({ proveedor: 'ACME' });

    const extras = parseSpecialistResult(
      '{"status":"done","summary":"Extracted.","artifacts":[],"sources":[],"errors":[],"proveedor":"ACME","numero":"390"}',
    );
    expect(extras?.data).toEqual({ proveedor: 'ACME', numero: '390' });
  });
});
