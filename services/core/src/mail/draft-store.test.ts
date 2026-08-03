import { describe, expect, it } from 'vitest';
import { clearMailDraft, getMailDraft, setMailDraft } from './draft-store.js';

describe('mail draft store', () => {
  it('stages and clears one draft per project', () => {
    const projectId = '11111111-1111-1111-1111-111111111111';
    clearMailDraft(projectId);
    expect(getMailDraft(projectId)).toBeUndefined();
    const d = setMailDraft(projectId, {
      account: 'a@b.com',
      to: 'c@d.com',
      subject: 'Re: Hi',
      body: 'Thanks',
      signature: { kind: 'text', text: 'Saludos!\nEquipo de Click&Chef' },
      inReplyToUid: 42,
    });
    expect(getMailDraft(projectId)?.body).toBe('Thanks');
    expect(getMailDraft(projectId)?.id).toBe(d.id);
    setMailDraft(projectId, {
      account: 'a@b.com',
      to: 'c@d.com',
      subject: 'Re: Hi',
      body: 'Revised',
      signature: { kind: 'text', text: 'Saludos!\nEquipo de Click&Chef' },
      inReplyToUid: 42,
    });
    expect(getMailDraft(projectId)?.body).toBe('Revised');
    clearMailDraft(projectId);
    expect(getMailDraft(projectId)).toBeUndefined();
  });
});
