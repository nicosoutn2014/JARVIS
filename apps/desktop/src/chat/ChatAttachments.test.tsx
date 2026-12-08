import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatAttachments } from './ChatAttachments.js';

describe('ChatAttachments', () => {
  it('renders a zoomable image and an openable file chip', () => {
    const html = renderToStaticMarkup(
      <ChatAttachments
        attachments={[
          {
            id: 'img-1',
            name: 'shot.jpg',
            kind: 'image',
            href: 'http://127.0.0.1:4820/v1/chat/attachments/img-1',
            previewUrl: 'http://127.0.0.1:4820/v1/chat/attachments/img-1',
          },
          {
            id: 'csv-1',
            name: 'funnel.csv',
            kind: 'spreadsheet',
            href: 'http://127.0.0.1:4820/v1/chat/attachments/csv-1',
          },
        ]}
        onError={vi.fn()}
      />,
    );
    expect(html).toContain('View shot.jpg');
    expect(html).toContain('Open funnel.csv');
    expect(html).toContain('funnel.csv');
  });
});
