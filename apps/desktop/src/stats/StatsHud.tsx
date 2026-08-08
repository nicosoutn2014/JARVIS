import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
} from 'react';
import type { StatsCard } from '@jarvis/contracts';
import { layoutOrbit } from './layoutOrbit.js';

const MAX_VISIBLE_CARDS = 8;

function LabeledChart(props: {
  labels: string[];
  values: number[];
  mode: 'bars' | 'line';
}): JSX.Element {
  const w = 200;
  const h = 72;
  const padL = 4;
  const padR = 4;
  const padT = 6;
  const padB = 16;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const vals = props.values;
  const min = Math.min(0, ...vals);
  const max = Math.max(...vals);
  const span = max - min || 1;
  const n = vals.length;
  const slot = plotW / Math.max(n, 1);

  const yAt = (v: number): number => padT + plotH - ((v - min) / span) * plotH;

  return (
    <svg
      className="stats-hud-chart"
      viewBox={`0 0 ${String(w)} ${String(h)}`}
      aria-hidden
    >
      {props.labels.map((label, i) => {
        const x = padL + i * slot + slot / 2;
        return (
          <text
            key={`l-${label}-${String(i)}`}
            x={x}
            y={h - 2}
            textAnchor="middle"
            className="stats-hud-chart-label"
          >
            {label}
          </text>
        );
      })}
      {props.mode === 'bars'
        ? vals.map((v, i) => {
            const barW = Math.max(4, slot * 0.55);
            const x = padL + i * slot + (slot - barW) / 2;
            const y = yAt(v);
            const height = Math.max(1, padT + plotH - y);
            return (
              <rect
                key={`b-${String(i)}`}
                x={x}
                y={y}
                width={barW}
                height={height}
                rx={1.5}
                className="stats-hud-chart-bar"
              />
            );
          })
        : null}
      {props.mode === 'line' ? (
        <>
          <polyline
            fill="none"
            className="stats-hud-chart-line"
            points={vals
              .map((v, i) => {
                const x = padL + i * slot + slot / 2;
                return `${String(x)},${String(yAt(v))}`;
              })
              .join(' ')}
          />
          {vals.map((v, i) => {
            const x = padL + i * slot + slot / 2;
            return (
              <circle
                key={`d-${String(i)}`}
                cx={x}
                cy={yAt(v)}
                r={2.2}
                className="stats-hud-chart-dot"
              />
            );
          })}
        </>
      ) : null}
    </svg>
  );
}

function CardBody(props: {
  card: StatsCard;
  onDismiss: () => void;
}): JSX.Element {
  const { card } = props;
  return (
    <>
      <header className="stats-hud-card-head">
        <strong>{card.title}</strong>
        <button
          type="button"
          className="stats-hud-card-close"
          aria-label={`Dismiss ${card.title}`}
          onClick={(e) => {
            e.stopPropagation();
            props.onDismiss();
          }}
        >
          ×
        </button>
      </header>
      {card.subtitle ? <p className="stats-hud-sub">{card.subtitle}</p> : null}
      {card.kind === 'kpi' || card.kind === 'sparkline' || card.kind === 'bars' ? (
        <p className="stats-hud-value">
          {card.value !== undefined ? String(card.value) : '—'}
          {card.unit ? <span className="stats-hud-unit"> {card.unit}</span> : null}
        </p>
      ) : null}
      {card.chart && card.chart.labels.length >= 2 ? (
        <LabeledChart
          labels={card.chart.labels}
          values={card.chart.values}
          mode={card.kind === 'bars' ? 'bars' : 'line'}
        />
      ) : null}
      {card.kind === 'list' && card.items ? (
        <ul className="stats-hud-list">
          {card.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

export interface StatsHudProps {
  cards: StatsCard[];
  focusedId: string | null;
  onDismiss: (id: string) => void;
  onClear: () => void;
  onUnfocus: () => void;
  onFocus: (id: string) => void;
  /** Shared ellipse with Result HUD chips (slot offset into the ring). */
  orbitOffset?: number;
  /** Total slots on the shared ellipse (stats + minimized results, …). */
  orbitTotal?: number;
}

export function StatsHud(props: StatsHudProps): JSX.Element | null {
  const rootRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });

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
  }, [props.cards.length]);

  useEffect(() => {
    if (!props.focusedId) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') props.onUnfocus();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [props.focusedId, props.onUnfocus]);

  if (props.cards.length === 0) return null;

  const orbitCards = props.focusedId
    ? props.cards.filter((c) => c.id !== props.focusedId)
    : props.cards;
  const focused = props.focusedId
    ? props.cards.find((c) => c.id === props.focusedId)
    : undefined;
  const positions = layoutOrbit(orbitCards.length, size.w, size.h, {
    offset: props.orbitOffset ?? 0,
    total: props.orbitTotal ?? orbitCards.length,
  });

  return (
    <div
      ref={rootRef}
      className="stats-hud"
      data-focused={props.focusedId ? '1' : undefined}
      aria-label="Stats HUD"
    >
      {props.focusedId ? (
        <button
          type="button"
          className="stats-hud-backdrop"
          aria-label="Dismiss focus"
          onClick={props.onUnfocus}
        />
      ) : null}
      <button type="button" className="stats-hud-clear" onClick={props.onClear}>
        Clear HUD
      </button>
      {orbitCards.map((card, i) => {
        const pos = positions[i] ?? { x: 50, y: 50 };
        const density = card.density ?? (card.chart ? 'chart' : 'compact');
        const chartWide = Boolean(card.chart && card.chart.labels.length > 7);
        const style = {
          '--hud-x': `${String(pos.x)}%`,
          '--hud-y': `${String(pos.y)}%`,
        } as CSSProperties;
        return (
          <article
            key={card.id}
            className="stats-hud-card"
            data-severity={card.severity}
            data-density={density}
            data-chart-wide={chartWide ? '1' : undefined}
            data-dimmed={props.focusedId ? '1' : undefined}
            style={style}
            onClick={() => {
              props.onFocus(card.id);
            }}
          >
            <CardBody card={card} onDismiss={() => props.onDismiss(card.id)} />
          </article>
        );
      })}
      {focused ? (
        <article
          className="stats-hud-card stats-hud-card-focused"
          data-severity={focused.severity}
          data-density={focused.density ?? (focused.chart ? 'chart' : 'compact')}
          data-chart-wide={
            focused.chart && focused.chart.labels.length > 7 ? '1' : undefined
          }
        >
          <CardBody
            card={focused}
            onDismiss={() => {
              props.onDismiss(focused.id);
            }}
          />
        </article>
      ) : null}
    </div>
  );
}

export function useStatsHudState(): {
  cards: StatsCard[];
  focusedId: string | null;
  pushCard: (card: StatsCard) => void;
  dismiss: (id: string) => void;
  clear: () => void;
  focus: (id: string) => void;
  unfocus: () => void;
} {
  const [cards, setCards] = useState<StatsCard[]>([]);
  const [focusedId, setFocusedId] = useState<string | null>(null);

  const pushCard = useCallback(
    (card: StatsCard) => {
      setCards((prev) => {
        const next = prev.some((c) => c.id === card.id)
          ? prev.map((c) => (c.id === card.id ? card : c))
          : [...prev, card];
        if (next.length <= MAX_VISIBLE_CARDS) return next;
        const focused = next.find((c) => c.id === focusedId);
        const rest = next.filter((c) => c.id !== focusedId);
        const keep = rest.slice(-(MAX_VISIBLE_CARDS - (focused ? 1 : 0)));
        return focused ? [...keep, focused] : keep;
      });
    },
    [focusedId],
  );

  const dismiss = useCallback((id: string) => {
    setCards((prev) => prev.filter((c) => c.id !== id));
    setFocusedId((f) => (f === id ? null : f));
  }, []);

  const clear = useCallback(() => {
    setCards([]);
    setFocusedId(null);
  }, []);

  const focus = useCallback((id: string) => {
    setFocusedId(id);
  }, []);

  const unfocus = useCallback(() => {
    setFocusedId(null);
  }, []);

  return { cards, focusedId, pushCard, dismiss, clear, focus, unfocus };
}
