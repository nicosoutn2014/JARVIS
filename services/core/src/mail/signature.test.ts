import { describe, expect, it } from 'vitest';
import {
  FALLBACK_SIGNATURE_TEXT,
  isSupportMailbox,
  resolveMailSignature,
} from './signature.js';

describe('mail signature', () => {
  it('detects support / soporte mailboxes', () => {
    expect(isSupportMailbox('support@clicknchef.com')).toBe(true);
    expect(isSupportMailbox('soporte@clicknchef.com')).toBe(true);
    expect(isSupportMailbox('info@clicknchef.com')).toBe(false);
  });

  it('uses text fallback for non-support accounts', async () => {
    const sig = await resolveMailSignature('info@clicknchef.com');
    expect(sig).toEqual({ kind: 'text', text: FALLBACK_SIGNATURE_TEXT });
    expect(sig.text).toBe('Saludos!\nEquipo de Click&Chef');
  });

  it('loads PNG for support when file is readable', async () => {
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const sig = await resolveMailSignature('support@clicknchef.com', {
      readPng: async () => fakePng,
    });
    expect(sig.kind).toBe('image');
    expect(sig.imageBase64).toBe(fakePng.toString('base64'));
    expect(sig.text).toBe(FALLBACK_SIGNATURE_TEXT);
  });
});
