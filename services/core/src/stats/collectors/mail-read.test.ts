import { describe, expect, it } from 'vitest';
import {
  decodeQuotedPrintableish,
  extractEmailAddress,
  extractMailBody,
  replySubject,
  stripHtmlToText,
  truncateBody,
} from './mail-read.js';

describe('extractMailBody', () => {
  it('prefers text/plain over html', () => {
    const source = [
      'From: a@b.com',
      'Content-Type: multipart/alternative; boundary="bnd"',
      '',
      '--bnd',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Hello plain',
      '--bnd',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<p>Hello <b>html</b></p>',
      '--bnd--',
    ].join('\n');
    expect(extractMailBody(source)).toContain('Hello plain');
  });

  it('strips html when plain missing', () => {
    const source = [
      'Content-Type: text/html; charset=utf-8',
      '',
      '<p>Hi &amp; welcome</p>',
    ].join('\n');
    expect(extractMailBody(source)).toContain('Hi & welcome');
  });

  it('decodes UTF-8 quoted-printable (ó not Ã³)', () => {
    const source = [
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      'Hola, mi buz=C3=B3n esper=C3=B3',
    ].join('\n');
    expect(extractMailBody(source)).toBe('Hola, mi buzón esperó');
  });

  it('decodes base64 utf-8 bodies', () => {
    const b64 = Buffer.from('Pedido cancelado', 'utf8').toString('base64');
    const source = [
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: base64',
      '',
      b64,
    ].join('\n');
    expect(extractMailBody(source)).toBe('Pedido cancelado');
  });

  it('strips html leaked into a plain part', () => {
    const source = [
      'Content-Type: text/plain; charset="UTF-8"',
      '',
      'charset="UTF-8" <div dir="auto">Hola le?</div>',
    ].join('\n');
    const body = extractMailBody(source);
    expect(body).not.toContain('<div');
    expect(body).toContain('Hola le?');
  });

  it('truncates long bodies', () => {
    const { text, truncated } = truncateBody('x'.repeat(20), 10);
    expect(truncated).toBe(true);
    expect(text.startsWith('xxxxxxxxxx')).toBe(true);
    expect(text).toContain('truncated');
  });

  it('extracts reply address and Re: subject', () => {
    expect(extractEmailAddress('Ada <ada@example.com>')).toBe('ada@example.com');
    expect(replySubject('Hello')).toBe('Re: Hello');
    expect(replySubject('Re: Hello')).toBe('Re: Hello');
  });

  it('decodeQuotedPrintableish + stripHtml helpers', () => {
    expect(decodeQuotedPrintableish('caf=C3=A9')).toBe('café');
    expect(stripHtmlToText('<div>Hi<br>there</div>')).toMatch(/Hi\s+there/);
  });
});
