import { describe, expect, it } from 'vitest';
import { extractSpecId, jobCompletionNotice, truncateSpoken } from './notify.js';

describe('extractSpecId', () => {
  it('finds FEAT ids', () => {
    expect(extractSpecId('Created FEAT-104 under specs/features/')).toBe('FEAT-104');
  });
});

describe('jobCompletionNotice', () => {
  it('prefers specialist summary for spec when present', () => {
    expect(
      jobCompletionNotice({
        agentId: 'spec',
        ok: true,
        summary: 'Wrote FEAT-042 to specs/features/FEAT-042-foo/',
        language: 'en',
      }),
    ).toMatch(/^Done\. Wrote FEAT-042/);
  });

  it('falls back to Spec template when summary is only verify noise', () => {
    expect(
      jobCompletionNotice({
        agentId: 'spec',
        ok: true,
        summary: 'Verified FEAT-042',
        language: 'en',
      }),
    ).toMatch(/Spec FEAT-042 is ready/i);
  });

  it('uses discovery label for generic success', () => {
    expect(
      jobCompletionNotice({
        agentId: 'discovery',
        ok: true,
        summary: 'Cancellation window is 48 hours.',
        language: 'en',
      }),
    ).toMatch(/Discovery is back/i);
  });

  it('speaks failure plainly in English even if language=es', () => {
    expect(
      jobCompletionNotice({
        agentId: 'discovery',
        ok: false,
        summary: 'brain index missing',
        language: 'es',
      }),
    ).toMatch(/Discovery hit a snag/i);
  });

  it('uses cancel wording when summary is Cancelled', () => {
    expect(
      jobCompletionNotice({
        agentId: 'spec',
        ok: false,
        summary: 'Cancelled',
        language: 'en',
      }),
    ).toMatch(/Cancelled the Spec job/i);
  });

  it('does not mid-clause clip a long stats board brief', () => {
    const long =
      'Board brief — today is flat: 0 bookings, 0 revenue, 0 new Sentry errors, ' +
      '0 emails (vs 2 yesterday); this week 1 booking (–67% vs 3 last week) and ' +
      '0 revenue this month vs 415 ARS prior month, with 19 unresolved Sentry ' +
      'issues and lifetime downloads at 2,261. Watch: last month 4 of 12 ' +
      'bookings failed payment — dig into payments if you want.';
    const notice = jobCompletionNotice({
      agentId: 'stats',
      ok: true,
      summary: long,
    });
    expect(notice).toMatch(/^Stats is back\./);
    expect(notice).toContain('2,261');
    expect(notice).toContain('failed payment');
    expect(notice.endsWith('…')).toBe(false);
    expect(notice).not.toMatch(/4 of…$/);
  });

  it('does not clip a multi-article web summary mid-title', () => {
    const long =
      'Found the latest news on unified AI systems and opened the 4 most ' +
      "relevant articles in your browser: Amida's DataLoom unified data " +
      "intelligence platform, LEO Technologies' Verus ION agentic AI, " +
      'unified AI oversight in health systems, and Forbes on the rise of ' +
      'the unified data platform.';
    const notice = jobCompletionNotice({
      agentId: 'web',
      ok: true,
      summary: long,
    });
    expect(notice).toMatch(/^Web is back\./);
    expect(notice).toContain('Forbes');
    expect(notice).toContain('unified data platform');
    expect(notice.endsWith('…')).toBe(false);
  });
});

describe('truncateSpoken', () => {
  it('ends on a sentence when over max', () => {
    const text =
      'First sentence is complete. Second sentence goes on and on with filler ' +
      'words so we exceed the small budget for sure.';
    const out = truncateSpoken(text, 60);
    expect(out).toBe('First sentence is complete.');
    expect(out.endsWith('…')).toBe(false);
  });
});

