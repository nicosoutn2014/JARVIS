import { describe, expect, it } from 'vitest';
import {
  createMailTriageSession,
  MAIL_TRIAGE_MAX,
  triageAdvance,
  triageCurrent,
  triageDone,
  triageRemaining,
} from './triage.js';

describe('mail triage session', () => {
  it('caps at MAIL_TRIAGE_MAX and advances cursor', () => {
    const items = Array.from({ length: 8 }, (_, i) => ({
      uid: i + 1,
      account: 'a@b.com',
      folder: 'INBOX',
      subject: `S${String(i)}`,
      from: 'x',
    }));
    let s = createMailTriageSession(items);
    expect(s.items).toHaveLength(MAIL_TRIAGE_MAX);
    expect(triageCurrent(s)?.uid).toBe(1);
    s = triageAdvance(s);
    expect(triageCurrent(s)?.uid).toBe(2);
    expect(triageRemaining(s)).toBe(MAIL_TRIAGE_MAX - 1);
    for (let i = 0; i < MAIL_TRIAGE_MAX; i += 1) s = triageAdvance(s);
    expect(triageDone(s)).toBe(true);
  });
});
