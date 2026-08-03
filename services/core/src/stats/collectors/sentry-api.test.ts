import { describe, expect, it } from 'vitest';
import {
  buildIssueSpokenHint,
  extractTopFrames,
  parseLatestEvent,
  type SentryIssue,
} from './sentry-api.js';

describe('sentry-api dig-in helpers', () => {
  it('extracts newest in-app frames from an exception entry', () => {
    const frames = extractTopFrames(
      {
        entries: [
          {
            type: 'exception',
            data: {
              values: [
                {
                  stacktrace: {
                    frames: [
                      { filename: 'node_modules/x.js', function: 'lib', lineNo: 1, inApp: false },
                      { filename: 'src/App.tsx', function: 'Checkout', lineNo: 42, inApp: true },
                      { filename: 'src/pay.ts', function: 'charge', lineNo: 10, inApp: true },
                    ],
                  },
                },
              ],
            },
          },
        ],
      },
      4,
    );
    expect(frames[0]).toMatchObject({ filename: 'src/pay.ts', function: 'charge', lineno: 10 });
    expect(frames[1]).toMatchObject({ filename: 'src/App.tsx', function: 'Checkout' });
  });

  it('parses latest event tags and frames', () => {
    const event = parseLatestEvent({
      eventID: 'abc123',
      title: 'TypeError: x',
      culprit: 'CheckoutScreen',
      tags: [
        { key: 'environment', value: 'production' },
        { key: 'release', value: '1.2.3' },
        { key: 'noise', value: 'skip-me' },
      ],
      entries: [
        {
          type: 'exception',
          data: {
            values: [
              {
                stacktrace: {
                  frames: [{ filename: 'src/a.ts', function: 'boom', lineNo: 9, inApp: true }],
                },
              },
            ],
          },
        },
      ],
    });
    expect(event?.eventId).toBe('abc123');
    expect(event?.environment).toBe('production');
    expect(event?.release).toBe('1.2.3');
    expect(event?.tags.some((t) => t.key === 'noise')).toBe(false);
    expect(event?.topFrames[0]?.function).toBe('boom');
  });

  it('builds a speakable dig-in hint', () => {
    const issue: SentryIssue = {
      id: '1',
      shortId: 'REACT-NATIVE-2R',
      title: 'TypeError: undefined',
      culprit: 'Checkout',
      level: 'error',
      count: 12,
      userCount: 4,
      firstSeen: '',
      lastSeen: '',
      permalink: '',
      status: 'unresolved',
    };
    const hint = buildIssueSpokenHint(
      issue,
      {
        eventId: 'e1',
        environment: 'production',
        release: '2.0.0',
        topFrames: [{ filename: 'src/pay.ts', function: 'charge', lineno: 10, inApp: true }],
        tags: [],
      },
      'P0',
    );
    expect(hint).toMatch(/REACT-NATIVE-2R/);
    expect(hint).toMatch(/production/);
    expect(hint).toMatch(/src\/pay\.ts/);
    expect(hint).toMatch(/P0/);
  });
});
