import { describe, expect, it } from 'vitest';
import { redactForSpeech } from './redact.js';

describe('redactForSpeech', () => {
  it('leaves ordinary sentences alone', () => {
    const r = redactForSpeech('The patch landed cleanly.');
    expect(r.count).toBe(0);
    expect(r.text).toBe('The patch landed cleanly.');
  });

  it('redacts prefixed API keys and assignments', () => {
    const r = redactForSpeech(
      'Use sk-abcdefghijklmnopqrstuvwxyz123456 and API_KEY=supersecretvalue',
    );
    expect(r.count).toBeGreaterThanOrEqual(2);
    expect(r.text).toContain('[redacted]');
    expect(r.text).not.toContain('sk-abc');
    expect(r.text).not.toContain('supersecretvalue');
  });

  it('redacts JWTs and PEM blocks', () => {
    const jwt =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturepartgoeshere';
    const pem = '-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----';
    const r = redactForSpeech(`token ${jwt} key ${pem}`);
    expect(r.rules).toEqual(expect.arrayContaining(['jwt', 'private-key-block']));
    expect(r.text).not.toContain('eyJ');
    expect(r.text).not.toContain('BEGIN PRIVATE');
  });
});
