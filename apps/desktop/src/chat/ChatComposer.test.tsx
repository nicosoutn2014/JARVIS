import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatComposer } from './ChatComposer.js';

describe('ChatComposer', () => {
  it('shows chips and an attach control', () => {
    const html = renderToStaticMarkup(
      <ChatComposer
        value=""
        busy={false}
        attachments={[
          {
            id: '1',
            name: 'shot.png',
            mime: 'image/png',
            kind: 'image',
            size: 12,
            dataBase64: 'xx',
            previewUrl: 'blob:shot',
          },
        ]}
        composerRef={createRef<HTMLTextAreaElement>()}
        onChange={vi.fn()}
        onAttachmentsChange={vi.fn()}
        onError={vi.fn()}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(html).toContain('composer-chips');
    expect(html).toContain('shot.png');
    expect(html).toContain('Attach screenshot, PDF, or spreadsheet');
    expect(html).toContain('paste / drop');
  });
});
