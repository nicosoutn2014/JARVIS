import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
} from 'react';
import type { ResultPanel } from '@jarvis/contracts';
import { layoutOrbit } from '../stats/layoutOrbit.js';
import { HtmlMockup } from './HtmlMockup.js';
import { MermaidDiagram } from './MermaidDiagram.js';
import { ResultMarkdown } from './ResultMarkdown.js';
import type { SessionResultItem } from './useResultPanelSession.js';

export interface ResultPanelHudProps {
  items: SessionResultItem[];
  onMinimize: (id: string) => void;
  onExpand: (id: string) => void;
  onClose: (id: string) => void;
  /** Shared ellipse with Stats HUD (slot offset into the ring). */
  orbitOffset?: number;
  /** Total slots on the shared ellipse (stats + minimized results, …). */
  orbitTotal?: number;
}

function cellText(value: string | number | boolean | null): string {
  if (value === null) return '—';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return String(value);
}

function ResultChart(props: { labels: string[]; values: number[] }): JSX.Element {
  const max = Math.max(...props.values, 1);
  return (
    <div className="result-panel-chart" role="img" aria-label="Chart">
      {props.labels.map((label, i) => {
        const v = props.values[i] ?? 0;
        const pct = Math.round((v / max) * 100);
        return (
          <div key={`${label}-${String(i)}`} className="result-panel-chart-col">
            <div className="result-panel-chart-bar-wrap">
              <div className="result-panel-chart-bar" style={{ height: `${String(pct)}%` }} />
            </div>
            <span className="result-panel-chart-value">{v}</span>
            <span className="result-panel-chart-label">{label}</span>
          </div>
        );
      })}
    </div>
  );
}

function PanelBody(props: { panel: ResultPanel }): JSX.Element {
  const p = props.panel;
  return (
    <div className="result-panel-body">
      {p.kind === 'table' && p.columns && p.rows ? (
        <div className="result-panel-table-wrap">
          <table className="result-panel-table">
            <thead>
              <tr>
                {p.columns.map((col) => (
                  <th key={col}>{col}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {p.rows.map((row, ri) => (
                <tr key={`r-${String(ri)}`}>
                  {row.map((cell, ci) => (
                    <td key={`c-${String(ri)}-${String(ci)}`}>{cellText(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {p.kind === 'chart' && p.chart ? (
        <ResultChart labels={p.chart.labels} values={p.chart.values} />
      ) : null}
      {p.kind === 'markdown' && p.body ? <ResultMarkdown content={p.body} /> : null}
      {p.kind === 'diagram' && p.source ? <MermaidDiagram source={p.source} /> : null}
      {(p.kind === 'mockup' || p.kind === 'wireframe') && p.html ? (
        <HtmlMockup html={p.html} title={p.title} />
      ) : null}
    </div>
  );
}

function ExpandedDock(props: {
  item: SessionResultItem;
  multi: boolean;
  onMinimize: () => void;
  onClose: () => void;
}): JSX.Element {
  const p = props.item.panel;
  return (
    <div
      className="result-panel-dock"
      data-kind={p.kind}
      data-multi={props.multi ? '1' : undefined}
    >
      <header className="result-panel-head">
        <div>
          <p className="result-panel-kicker">{p.kind}</p>
          <h2 className="result-panel-title">{p.title}</h2>
          {p.subtitle ? <p className="result-panel-sub">{p.subtitle}</p> : null}
        </div>
        <div className="result-panel-actions">
          <button
            type="button"
            className="result-panel-minimize"
            aria-label={`Minimize ${p.title}`}
            title="Minimize — keep on orbit"
            onClick={props.onMinimize}
          >
            –
          </button>
          <button
            type="button"
            className="result-panel-close"
            aria-label={`Close ${p.title}`}
            title="Close — remove from session"
            onClick={props.onClose}
          >
            ×
          </button>
        </div>
      </header>
      <PanelBody panel={p} />
    </div>
  );
}

/**
 * Session Result HUD: expanded docks + minimized chips orbiting the stage.
 * While any dock is open, orbit chips become a top tab strip so other panels
 * stay reachable. Minimize keeps the panel; close removes it for good.
 */
export function ResultPanelHud(props: ResultPanelHudProps): JSX.Element | null {
  const rootRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });

  const minimized = props.items.filter((i) => i.minimized);
  const expanded = props.items.filter((i) => !i.minimized);
  const focusMode = expanded.length > 0;

  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const sync = (): void => {
      const r = el.getBoundingClientRect();
      setSize({ w: r.width || 800, h: r.height || 600 });
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      ro.disconnect();
    };
  }, [props.items.length]);

  useEffect(() => {
    if (expanded.length === 0) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      // Esc minimizes the newest expanded panel (keeps it on the orbit).
      const newest = expanded.at(-1);
      if (newest) props.onMinimize(newest.id);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [expanded, props.onMinimize]);

  if (props.items.length === 0) return null;

  // Orbit layout only when nothing is expanded (chips would sit under docks).
  const positions = focusMode
    ? []
    : layoutOrbit(minimized.length, size.w, size.h, {
        offset: props.orbitOffset ?? 0,
        total: props.orbitTotal ?? minimized.length,
      });
  const multi = expanded.length > 1;

  return (
    <div
      ref={rootRef}
      className="result-panel-hud"
      data-expanded={focusMode ? String(expanded.length) : undefined}
      data-focus={focusMode ? '1' : undefined}
      aria-label="Result panels"
    >
      {focusMode ? (
        <button
          type="button"
          className="result-panel-backdrop"
          aria-label="Minimize focused result"
          onClick={() => {
            const newest = expanded.at(-1);
            if (newest) props.onMinimize(newest.id);
          }}
        />
      ) : null}

      {focusMode ? (
        <div className="result-panel-tabs" role="toolbar" aria-label="Result panel tabs">
          {props.items.map((item) => {
            const active = !item.minimized;
            return (
              <button
                key={item.id}
                type="button"
                className="result-panel-tab"
                data-kind={item.panel.kind}
                data-active={active ? '1' : undefined}
                aria-pressed={active}
                title={
                  active
                    ? `Minimize ${item.panel.title}`
                    : `Open ${item.panel.title}`
                }
                onClick={() => {
                  if (active) props.onMinimize(item.id);
                  else props.onExpand(item.id);
                }}
              >
                <span className="result-panel-tab-kind">{item.panel.kind}</span>
                <span className="result-panel-tab-title">{item.panel.title}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      {!focusMode
        ? minimized.map((item, i) => {
            const pos = positions[i] ?? { x: 50, y: 50 };
            const style = {
              '--hud-x': `${String(pos.x)}%`,
              '--hud-y': `${String(pos.y)}%`,
            } as CSSProperties;
            return (
              <article
                key={item.id}
                className="result-panel-orbit-chip"
                data-kind={item.panel.kind}
                style={style}
                onClick={() => {
                  props.onExpand(item.id);
                }}
              >
                <header className="result-panel-orbit-chip-head">
                  <span className="result-panel-orbit-chip-kind">{item.panel.kind}</span>
                  <button
                    type="button"
                    className="result-panel-close"
                    aria-label={`Close ${item.panel.title}`}
                    title="Close — remove from session"
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onClose(item.id);
                    }}
                  >
                    ×
                  </button>
                </header>
                <strong className="result-panel-orbit-chip-title">{item.panel.title}</strong>
                {item.panel.subtitle ? (
                  <p className="result-panel-orbit-chip-sub">{item.panel.subtitle}</p>
                ) : null}
              </article>
            );
          })
        : null}

      {focusMode ? (
        <div
          className="result-panel-expanded-stack"
          data-count={String(expanded.length)}
          data-tabs="1"
        >
          {expanded.map((item) => (
            <ExpandedDock
              key={item.id}
              item={item}
              multi={multi}
              onMinimize={() => {
                props.onMinimize(item.id);
              }}
              onClose={() => {
                props.onClose(item.id);
              }}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
