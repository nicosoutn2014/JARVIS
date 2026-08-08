import { describe, expect, it } from 'vitest';
import type { AutonomyEntry, StatsSnapshotView } from '@jarvis/contracts';
import {
  buildFactBrief,
  buildSpokenOutline,
  closingBriefOffer,
  formatAutonomySpoken,
  formatBoardSpoken,
  formatBriefFactsForNarration,
  greetingOpener,
} from './brief-speak.js';

describe('brief-speak', () => {
  it('greets by time of day when unsolicited', () => {
    expect(greetingOpener(true, 9)).toBe('Good morning.');
    expect(greetingOpener(true, 15)).toBe('Hey.');
    expect(greetingOpener(false, 9)).toBe('');
  });

  it('builds board lines from headline metrics (not missing headline fields)', () => {
    const view = {
      concepts: [
        {
          id: 'bookings',
          title: 'Bookings',
          headlineMetricKey: 'bookings.created.day',
          detailMetricKeys: ['bookings.created.day'],
          alert: false,
        },
        {
          id: 'revenue',
          title: 'Revenue',
          headlineMetricKey: 'revenue.bookings.day',
          detailMetricKeys: ['revenue.bookings.day'],
          alert: false,
        },
      ],
      metrics: [
        {
          key: 'bookings.created.day',
          valueNum: 12,
          window: 'day',
          source: 'mongo',
        },
        {
          key: 'revenue.bookings.day',
          valueNum: 4500,
          window: 'day',
          source: 'mongo',
          unit: 'usd',
        },
      ],
      comparisons: [
        {
          key: 'bookings.created.day',
          current: 12,
          baseline: 10,
          baselineLabel: 'yesterday',
          delta: 2,
          deltaPct: 20,
        },
      ],
    } as Pick<StatsSnapshotView, 'metrics' | 'comparisons' | 'concepts'>;

    const lines = formatBoardSpoken(view, 3);
    expect(lines[0]).toMatch(/12 bookings created today.*20% vs yesterday/);
    expect(lines[1]).toMatch(/Revenue \$4,500 today/);
  });

  it('does not speak raw Classified dumps; surfaces P0 conversationally', () => {
    const entries = [
      {
        id: '1',
        at: '2026-08-03T12:00:00.000Z',
        kind: 'sentry.classify',
        summary: 'Classified 20 unresolved · P0: REACT-NATIVE-2R (dry-run)',
        refs: { sentryShortId: 'REACT-NATIVE-2R', severity: 'P0' },
      },
      {
        id: '2',
        at: '2026-08-03T12:05:00.000Z',
        kind: 'sentry.classify',
        summary: 'Classified 20 unresolved · P0: REACT-NATIVE-2R (dry-run)',
        refs: { sentryShortId: 'REACT-NATIVE-2R', severity: 'P0' },
      },
    ] as AutonomyEntry[];

    const { spoken, hudLines } = formatAutonomySpoken(entries);
    expect(spoken).toBe('One P0 on Sentry: REACT-NATIVE-2R.');
    expect(spoken).not.toMatch(/Classified/);
    expect(hudLines.join(' ')).not.toMatch(/Classified/);
  });

  it('keeps fact brief free of a stock greeting (narrator owns the opener)', () => {
    const facts = buildFactBrief({
      unsolicited: true,
      boardLines: ['12 bookings today.', 'Revenue $4,500 today.'],
      autonomySpoken: 'One P0 on Sentry: REACT-NATIVE-2R.',
      offerMailPreview: false,
    });
    expect(facts.startsWith('Good morning')).toBe(false);
    expect(facts).toContain('12 bookings today');
    expect(facts).toMatch(/Want me to dig into REACT-NATIVE-2R/);
    expect(formatBriefFactsForNarration({
      boardLines: ['12 bookings today.'],
      autonomySpoken: 'Nothing autonomous since last brief.',
      offerMailPreview: false,
    })).toContain('CLOSE:');
  });

  it('closing offer prefers P0, then mail, then general dig-in', () => {
    expect(
      closingBriefOffer({
        boardLines: ['0 bookings this week.'],
        autonomySpoken: 'One P0 on Sentry: REACT-NATIVE-2R.',
        offerMailPreview: true,
        unreadCount: 3,
      }),
    ).toMatch(/REACT-NATIVE-2R/);
    expect(
      closingBriefOffer({
        boardLines: ['12 bookings today.'],
        autonomySpoken: 'Nothing autonomous since last brief.',
        offerMailPreview: true,
        unreadCount: 3,
      }),
    ).toMatch(/unread/);
    expect(
      closingBriefOffer({
        boardLines: ['0 bookings this week, down 100% vs last week.'],
        autonomySpoken: 'Nothing autonomous since last brief.',
        offerMailPreview: false,
      }),
    ).toMatch(/bookings/);
  });

  it('fallback spoken outline may add a light time-of-day opener', () => {
    const outline = buildSpokenOutline({
      unsolicited: true,
      hourLocal: 10,
      boardLines: ['12 bookings today.'],
      autonomySpoken: 'One P0 on Sentry: REACT-NATIVE-2R.',
      offerMailPreview: false,
    });
    expect(outline.startsWith('Good morning.')).toBe(true);
    expect(outline).toContain('12 bookings today');
    expect(outline).toMatch(/\?/);
  });
});
