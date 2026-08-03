import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MailDraftHud } from './MailDraftHud.js';

describe('MailDraftHud', () => {
  it('renders text signature in preview', () => {
    const html = renderToStaticMarkup(
      <MailDraftHud
        draft={{
          id: 'd1',
          account: 'info@example.com',
          to: 'user@example.com',
          subject: 'Re: Issue',
          body: 'We will review within 24 hours.',
          signature: { kind: 'text', text: 'Saludos!\nEquipo de Click&Chef' },
          createdAt: '2026-08-02T00:00:00.000Z',
        }}
        onDismiss={() => undefined}
      />,
    );
    expect(html).toContain('mail-draft-signature');
    expect(html).toContain('Equipo de Click&amp;Chef');
    expect(html).not.toContain('Send');
  });

  it('renders image signature in preview', () => {
    const html = renderToStaticMarkup(
      <MailDraftHud
        draft={{
          id: 'd2',
          account: 'support@example.com',
          to: 'user@example.com',
          subject: 'Re: Issue',
          body: 'Thanks for writing.',
          signature: {
            kind: 'image',
            text: 'Saludos!\nEquipo de Click&Chef',
            imageBase64: 'AAAA',
            imageMime: 'image/png',
          },
          createdAt: '2026-08-02T00:00:00.000Z',
        }}
        onDismiss={() => undefined}
      />,
    );
    expect(html).toContain('mail-draft-signature-img');
    expect(html).toContain('data:image/png;base64,AAAA');
  });
});
