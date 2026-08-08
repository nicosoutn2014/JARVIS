import type { JSX } from 'react';

/** Folding happens at 100% of the budget, so warn on the approach to it. */
const WARN_AT = 0.7;
const HIGH_AT = 0.9;

export function pressureLevel(contextChars: number, budget: number): 'calm' | 'warn' | 'high' {
  const ratio = budget > 0 ? contextChars / budget : 0;
  if (ratio >= HIGH_AT) return 'high';
  if (ratio >= WARN_AT) return 'warn';
  return 'calm';
}

export function formatCount(value: number): string {
  if (value < 1000) return String(value);
  return `${(value / 1000).toFixed(1)}k`;
}

export interface ContextMeterProps {
  /** Transcript size for the next round, in characters. */
  contextChars: number;
  /** Budget that triggers folding — `profile.maxContextChars`. */
  budget: number;
  /** Real prompt tokens for the last round, when the provider reports them. */
  promptTokens?: number;
}

/**
 * Context pressure for the turn in flight, measured against the same budget
 * that triggers compaction — a bar drawn from `numCtx` would sit calm while
 * rounds were already being folded, since `numCtx` is nominal for cloud
 * profiles. Prompt tokens ride along in the tooltip as the provider's own count.
 */
export function ContextMeter(props: ContextMeterProps): JSX.Element | null {
  if (props.budget <= 0) return null;
  const level = pressureLevel(props.contextChars, props.budget);
  const pct = Math.min(100, Math.round((props.contextChars / props.budget) * 100));
  const label = `${formatCount(props.contextChars)} / ${formatCount(props.budget)}`;
  const tokens =
    props.promptTokens !== undefined ? ` · ${formatCount(props.promptTokens)} prompt tokens` : '';

  return (
    <div
      className="context-meter"
      data-level={level}
      title={`Context ${String(pct)}% of budget — ${label} chars${tokens}`}
    >
      <span className="context-meter-label">{label} ctx</span>
      <span
        className="context-meter-track"
        role="progressbar"
        aria-label="Context usage"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <span className="context-meter-fill" style={{ width: `${String(pct)}%` }} />
      </span>
    </div>
  );
}
