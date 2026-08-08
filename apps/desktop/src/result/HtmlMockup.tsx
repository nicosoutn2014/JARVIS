import { useMemo, type JSX } from 'react';

export interface HtmlMockupProps {
  html: string;
  title: string;
}

/**
 * Lightweight HTML hardening for srcdoc mockups.
 * Keeps inline CSS + inline scripts (design-outputs style); strips remote embeds.
 */
export function prepareMockupHtml(html: string): string {
  let doc = html.trim();
  if (!doc) return '';

  // Fragment → minimal document so styles/scripts behave like a real page.
  if (!/<html[\s>]/i.test(doc)) {
    doc = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>${doc}</body></html>`;
  }

  return doc
    .replace(/<script\b[^>]*\bsrc\s*=\s*["'][^"']+["'][^>]*>\s*<\/script>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, '')
    .replace(/<embed\b[^>]*\/?>/gi, '');
}

/**
 * Sandboxed iframe for hi-fi HTML mockups (design-outputs style).
 * Scripts run in an opaque iframe origin — no parent access.
 */
export function HtmlMockup(props: HtmlMockupProps): JSX.Element {
  const srcDoc = useMemo(() => prepareMockupHtml(props.html), [props.html]);

  if (!srcDoc) {
    return <p className="result-panel-mockup-empty">Empty mockup HTML</p>;
  }

  return (
    <div className="result-panel-mockup">
      <iframe
        className="result-panel-mockup-frame"
        title={props.title}
        sandbox="allow-scripts"
        srcDoc={srcDoc}
        referrerPolicy="no-referrer"
      />
    </div>
  );
}
