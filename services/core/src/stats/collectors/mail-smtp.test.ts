import { describe, expect, it } from 'vitest';
import { buildMimeMessage, mailDomainFromAddress } from './mail-smtp.js';

describe('mail-smtp mime', () => {
  it('derives Message-ID domain from From (never localhost for real mailboxes)', () => {
    expect(mailDomainFromAddress('soporte@clickandchef.com')).toBe('clickandchef.com');
    const { messageId, raw } = buildMimeMessage({
      host: 'smtp.example.com',
      port: 587,
      secure: false,
      user: 'soporte@clickandchef.com',
      pass: 'x',
      from: 'soporte@clickandchef.com',
      to: 'user@gmail.com',
      subject: 'Re: Hola',
      body: 'Gracias por escribirnos.',
      signature: { kind: 'text', text: 'Saludos!\nEquipo de Click&Chef' },
    });
    expect(messageId).toMatch(/@clickandchef\.com>$/);
    expect(raw).toContain('Message-ID:');
    expect(raw).not.toContain('@localhost');
    expect(raw).toContain('To: user@gmail.com');
  });
});
