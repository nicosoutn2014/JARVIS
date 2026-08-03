import { describe, expect, it } from 'vitest';
import { collectImap } from './imap.js';
import { resolveImapAccounts, resolveImapHost } from './imap-accounts.js';
import { clusterMailTopics } from './imap-fetch.js';
import type { CollectorContext } from './types.js';

describe('imap-accounts', () => {
  it('parses ACCOUNTS JSON', () => {
    const accounts = resolveImapAccounts({
      STATS_IMAP_ACCOUNTS: JSON.stringify([
        { user: 'info@x.com', pass: 'a' },
        { user: 'soporte@x.com', pass: 'b' },
      ]),
    });
    expect(accounts).toHaveLength(2);
    expect(accounts[0]?.user).toBe('info@x.com');
  });

  it('falls back to USER/PASS + _2', () => {
    const accounts = resolveImapAccounts({
      STATS_IMAP_USER: 'info@x.com',
      STATS_IMAP_PASS: 'a',
      STATS_IMAP_USER_2: 'soporte@x.com',
      STATS_IMAP_PASS_2: 'b',
    });
    expect(accounts.map((a) => a.user)).toEqual(['info@x.com', 'soporte@x.com']);
  });

  it('resolves host/port', () => {
    const h = resolveImapHost(
      { STATS_IMAP_HOST: 'mail.example.com', STATS_IMAP_PORT: '993' },
      {},
    );
    expect(h.host).toBe('mail.example.com');
    expect(h.port).toBe(993);
    expect(h.tls).toBe(true);
  });
});

describe('clusterMailTopics', () => {
  it('buckets subjects', () => {
    const topics = clusterMailTopics([
      'Pago rechazado MP',
      'Ayuda con reserva',
      'Hello',
    ]);
    expect(topics.some((t) => t.startsWith('payments'))).toBe(true);
    expect(topics.some((t) => t.startsWith('support') || t.startsWith('bookings'))).toBe(
      true,
    );
  });
});

describe('collectImap', () => {
  const base = (): CollectorContext => ({
    projectRoot: '/tmp/p',
    config: {
      profile: 'clicknchef',
      timezone: 'America/Argentina/Buenos_Aires',
      metrics: [],
      sources: {
        imap: {
          envPrefix: 'STATS_IMAP_',
          folder: 'INBOX',
          mailboxes: ['info@x.com', 'soporte@x.com'],
        },
      },
    },
    secrets: {
      STATS_IMAP_HOST: 'imap.example.com',
      STATS_IMAP_PORT: '993',
      STATS_IMAP_ACCOUNTS: JSON.stringify([
        { user: 'info@x.com', pass: 'a' },
        { user: 'soporte@x.com', pass: 'b' },
      ]),
    },
    sinceBriefAt: '2026-07-01T00:00:00.000Z',
    signal: new AbortController().signal,
  });

  it('soft-fails when unconfigured', async () => {
    const result = await collectImap({
      ...base(),
      secrets: {},
    });
    expect(result.ok).toBe(false);
  });

  it('sums counts across mailboxes', async () => {
    const result = await collectImap(base(), async ({ account }) => ({
      user: account.user,
      count: account.user.startsWith('info') ? 3 : 5,
      subjects: account.user.startsWith('info')
        ? ['Pago MP']
        : ['Soporte urgente'],
    }));
    expect(result.ok).toBe(true);
    expect(result.metrics.find((m) => m.key === 'mail.received.day')?.valueNum).toBe(8);
    expect(result.metrics.find((m) => m.key === 'mail.received.info.day')?.valueNum).toBe(3);
    expect(result.metrics.find((m) => m.key === 'mail.received.prior_day')?.valueNum).toBe(0);
    expect(result.insights.some((i) => i.key === 'imap.new_mail')).toBe(true);
  });

  it('continues when one mailbox fails', async () => {
    const result = await collectImap(base(), async ({ account }) => {
      if (account.user.startsWith('info')) {
        return { user: account.user, count: 0, subjects: [], error: 'auth failed' };
      }
      return { user: account.user, count: 2, subjects: ['Hi'] };
    });
    expect(result.ok).toBe(true);
    expect(result.metrics.find((m) => m.key === 'mail.received.day')?.valueNum).toBe(2);
    expect(result.error).toContain('auth failed');
  });
});
