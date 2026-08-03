import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { formatFrom, MailPreviewHud } from './MailPreviewHud.js';

describe('MailPreviewHud', () => {
  it('formats From as display name', () => {
    expect(formatFrom('Ana Pérez <ana@example.com>')).toBe('Ana Pérez');
    expect(formatFrom('bob@example.com')).toBe('bob@example.com');
  });

  it('renders up to four cards and a more-count when truncated', () => {
    const html = renderToStaticMarkup(
      <MailPreviewHud
        preview={{
          title: 'Unread mail',
          totalMatching: 7,
          createdAt: '2026-08-02T00:00:00.000Z',
          messages: [
            {
              uid: 1,
              account: 'support@example.com',
              folder: 'INBOX',
              subject: 'Order late',
              from: 'Ana <ana@example.com>',
              date: '2026-08-01T12:00:00.000Z',
              unseen: true,
              snippet: 'Hola, mi pedido no llegó…',
              truncated: false,
            },
            {
              uid: 2,
              account: 'support@example.com',
              folder: 'INBOX',
              subject: 'Refund',
              from: 'Bob <bob@example.com>',
              date: '2026-08-01T11:00:00.000Z',
              unseen: true,
              snippet: 'Can I get a refund?',
              truncated: false,
            },
          ],
        }}
        onDismiss={() => undefined}
      />,
    );
    expect(html).toContain('Unread mail');
    expect(html).toContain('Order late');
    expect(html).toContain('Hola, mi pedido');
    expect(html).toContain('+5 more not shown');
    expect(html).toContain('mail-preview-badge');
  });

  it('renders nothing without messages', () => {
    const html = renderToStaticMarkup(
      <MailPreviewHud
        preview={{
          title: 'Unread mail',
          totalMatching: 0,
          messages: [],
          createdAt: '2026-08-02T00:00:00.000Z',
        }}
        onDismiss={() => undefined}
      />,
    );
    expect(html).toBe('');
  });
});
