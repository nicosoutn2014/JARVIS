import { describe, expect, it } from 'vitest';
import {
  formatAvailableMailboxes,
  isMailboxOnlyToken,
  mailboxMatchNeedles,
  pickImapAccounts,
  sanitizeMailSearchQuery,
} from './mailboxes.js';

const accounts = [
  { user: 'info@clickandchef.com', pass: 'x' },
  { user: 'soporte@clickandchef.com', pass: 'y' },
];

describe('mail mailbox aliases', () => {
  it('maps English support → soporte mailbox', () => {
    expect(mailboxMatchNeedles('support')).toEqual(
      expect.arrayContaining(['support', 'soporte']),
    );
    const hit = pickImapAccounts(accounts, 'support');
    expect(hit.map((a) => a.user)).toEqual(['soporte@clickandchef.com']);
  });

  it('maps info alias', () => {
    expect(pickImapAccounts(accounts, 'info').map((a) => a.user)).toEqual([
      'info@clickandchef.com',
    ]);
  });

  it('does not fall back to every mailbox on a bad filter', () => {
    expect(pickImapAccounts(accounts, 'billing@other.com')).toEqual([]);
  });

  it('strips mailbox-only queries so list-recent works', () => {
    expect(isMailboxOnlyToken('support')).toBe(true);
    expect(isMailboxOnlyToken('soporte')).toBe(true);
    expect(sanitizeMailSearchQuery('support')).toBeUndefined();
    expect(sanitizeMailSearchQuery('Agustin soporte')).toBe('Agustin');
    expect(sanitizeMailSearchQuery('mail from Agustin to support')).toBe('mail from Agustin');
  });

  it('lists configured mailboxes for errors', () => {
    expect(formatAvailableMailboxes(accounts)).toContain('soporte@clickandchef.com');
  });
});
