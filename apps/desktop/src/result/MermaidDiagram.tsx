import { useEffect, useId, useState, type JSX } from 'react';
import { sanitizeMermaidSource } from './sanitizeMermaid.js';

export interface MermaidDiagramProps {
  source: string;
}

/**
 * Client-only Mermaid renderer for the Result dock.
 * Sanitizes common LLM fence/title mistakes; on failure shows the error + source.
 */
export function MermaidDiagram(props: MermaidDiagramProps): JSX.Element {
  const reactId = useId().replace(/:/g, '');
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [normalized, setNormalized] = useState('');

  useEffect(() => {
    let cancelled = false;
    setSvg(null);
    setError(null);
    const source = sanitizeMermaidSource(props.source);
    setNormalized(source);
    if (!source) {
      setError('Empty diagram source');
      return;
    }

    void (async () => {
      try {
        const mermaid = (await import('mermaid')).default;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: 'dark',
          fontFamily: 'inherit',
        });
        const id = `jarvis-mmd-${reactId}-${String(Date.now())}`;
        const { svg: rendered } = await mermaid.render(id, source);
        if (!cancelled) setSvg(rendered);
      } catch (err: unknown) {
        if (cancelled) return;
        const message =
          err instanceof Error
            ? err.message.replace(/\n+/g, ' ').slice(0, 280)
            : 'Mermaid parse/render failed';
        setError(message);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [props.source, reactId]);

  if (error) {
    return (
      <div className="result-panel-diagram-error">
        <p className="result-panel-diagram-error-msg">
          Diagram could not render — {error}
        </p>
        <p className="result-panel-diagram-error-hint">
          Tip: ASCII node ids, quoted labels with spaces, and at least one edge
          (`A --&gt; B`) usually fix LLM Mermaid.
        </p>
        <pre className="result-panel-diagram-fallback" aria-label="Diagram source">
          {normalized || props.source}
        </pre>
      </div>
    );
  }

  if (!svg) {
    return <div className="result-panel-diagram-loading" aria-busy="true" />;
  }

  return (
    <div
      className="result-panel-diagram"
      role="img"
      aria-label="Diagram"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
