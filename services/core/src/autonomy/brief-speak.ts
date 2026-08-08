import type {
  AutonomyEntry,
  StatsComparison,
  StatsConcept,
  StatsMetric,
  StatsSnapshotView,
} from '@jarvis/contracts';

/** Short opener for unsolicited soft-wake / morning brief. */
export function greetingOpener(unsolicited: boolean, hourLocal: number): string {
  if (!unsolicited) return '';
  if (hourLocal >= 5 && hourLocal < 12) return 'Good morning.';
  if (hourLocal >= 12 && hourLocal < 18) return 'Hey.';
  return 'Good evening.';
}

/**
 * One speakable board line from a concept headline metric + optional vs-baseline.
 * Concepts only store `headlineMetricKey` — never invent a free-form headline field.
 */
export function formatConceptSpoken(
  view: Pick<StatsSnapshotView, 'metrics' | 'comparisons' | 'concepts'>,
  conceptId: string,
): string | undefined {
  const concept = view.concepts.find((c) => c.id === conceptId);
  if (!concept) return undefined;
  const metric = view.metrics.find((m) => m.key === concept.headlineMetricKey);
  if (!metric || typeof metric.valueNum !== 'number') return undefined;
  const cmp = view.comparisons.find((c) => c.key === concept.headlineMetricKey);
  return speakConcept(concept, metric, cmp);
}

export function formatBoardSpoken(
  view: Pick<StatsSnapshotView, 'metrics' | 'comparisons' | 'concepts'>,
  max = 3,
): string[] {
  const order = ['bookings', 'revenue', 'payments', 'reliability', 'support'] as const;
  const lines: string[] = [];
  for (const id of order) {
    const line = formatConceptSpoken(view, id);
    if (line) lines.push(line);
    if (lines.length >= max) break;
  }
  return lines;
}

/**
 * HUD can keep richer ledger text; speech must stay conversational.
 * Skip raw “Classified N unresolved …” dumps — surface P0 / Spec / resolves.
 */
export function formatAutonomySpoken(entries: AutonomyEntry[]): {
  hudLines: string[];
  spoken: string;
} {
  const p0Ids: string[] = [];
  const seenP0 = new Set<string>();
  const specs: string[] = [];
  let resolved = 0;
  let proposed = 0;
  const hudLines: string[] = [];

  for (const e of entries) {
    if (e.kind === 'ops.brief') continue;

    if (e.kind === 'spec.fix' || e.kind === 'tech_lead.decision') {
      specs.push(e.summary);
      hudLines.push(e.summary);
      continue;
    }

    if (e.kind === 'sentry.resolve') {
      resolved += 1;
      hudLines.push(e.summary);
      continue;
    }

    if (e.kind === 'sentry.resolve.proposed') {
      proposed += 1;
      if (hudLines.length < 5) hudLines.push(e.summary);
      continue;
    }

    if (e.kind === 'sentry.classify') {
      const short =
        e.refs.sentryShortId ??
        e.summary.match(/\b([A-Z][A-Z0-9]+-\d+)\b/)?.[1];
      if (e.refs.severity === 'P0' && short && !seenP0.has(short)) {
        seenP0.add(short);
        p0Ids.push(short);
        hudLines.push(`P0 ${short}`);
      } else if (hudLines.length === 0 && short && e.refs.severity === 'P0') {
        hudLines.push(`P0 ${short}`);
      }
      // Never push the raw "Classified N unresolved…" string to speech/HUD wall.
      continue;
    }

    if (hudLines.length < 5) hudLines.push(e.summary);
  }

  const spokenParts: string[] = [];
  if (specs.length > 0) {
    spokenParts.push(specs[0]!);
  }
  if (p0Ids.length > 0) {
    const listed = p0Ids.slice(0, 2).join(' and ');
    spokenParts.push(
      p0Ids.length === 1
        ? `One P0 on Sentry: ${listed}.`
        : `P0s on Sentry: ${listed}.`,
    );
  }
  if (resolved > 0) {
    spokenParts.push(
      resolved === 1
        ? 'I resolved one stale Sentry issue.'
        : `I resolved ${String(resolved)} stale Sentry issues.`,
    );
  } else if (proposed > 0) {
    spokenParts.push(
      proposed === 1
        ? 'I flagged one stale Sentry issue to close.'
        : `I flagged ${String(proposed)} stale Sentry issues to close.`,
    );
  }

  return {
    hudLines: hudLines.slice(0, 5),
    spoken:
      spokenParts.length > 0
        ? spokenParts.join(' ')
        : 'Nothing autonomous since last brief.',
  };
}

/** Closing offer — dig-in / mail / next move (always one, never a laundry list). */
export function closingBriefOffer(options: {
  boardLines: string[];
  autonomySpoken: string;
  unreadCount?: number;
  offerMailPreview: boolean;
}): string {
  // Sentry short ids: REACT-NATIVE-2R, CLICKNCHEF-1A2, PROJECT-123
  const p0 = options.autonomySpoken.match(/\b([A-Z]+(?:-[A-Z0-9]+)+)\b/)?.[1];
  if (p0) {
    return `Want me to dig into ${p0}, or pick another line on the board?`;
  }
  if (options.offerMailPreview && (options.unreadCount ?? 0) > 0) {
    return `Support has ${String(options.unreadCount)} unread — want me to show them?`;
  }
  const bookingsCold = options.boardLines.some((l) =>
    /\b0 bookings\b|bookings[^.]{0,40}\bdown\b/i.test(l),
  );
  if (bookingsCold) {
    return 'Want me to dig into bookings, or suggest a next move?';
  }
  return 'Want me to dig into any of these, or suggest a next move?';
}

/** Fact lines only — no stock greeting (the model narrates the opener). */
export function buildFactBrief(options: {
  boardLines: string[];
  autonomySpoken: string;
  unreadCount?: number;
  offerMailPreview: boolean;
  /** When true, include empty-safe autonomy / board placeholders. */
  unsolicited?: boolean;
}): string {
  const parts: string[] = [];

  if (options.boardLines.length > 0) {
    parts.push(options.boardLines.join(' '));
  } else if (options.unsolicited) {
    parts.push("I don't have a fresh board snapshot yet.");
  }

  if (
    options.autonomySpoken &&
    options.autonomySpoken !== 'Nothing autonomous since last brief.'
  ) {
    parts.push(options.autonomySpoken);
  } else if (options.unsolicited) {
    parts.push('Nothing autonomous since last brief.');
  }

  // Mail offer is folded into closingBriefOffer when unread > 0.
  if (parts.length > 0) {
    parts.push(closingBriefOffer(options));
  }

  return parts.filter((s) => s.trim()).join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Fallback when narration is unavailable: light time-of-day opener + facts.
 * Prefer {@link narrateOpsBriefSpeech} for a human soft-wake.
 */
export function buildSpokenOutline(options: {
  unsolicited: boolean;
  hourLocal: number;
  boardLines: string[];
  autonomySpoken: string;
  unreadCount?: number;
  offerMailPreview: boolean;
}): string {
  const facts = buildFactBrief(options);
  const hi = greetingOpener(options.unsolicited, options.hourLocal);
  return [hi, facts].filter((s) => s.trim()).join(' ').replace(/\s+/g, ' ').trim();
}

/** Compact fact block for the narration model (not spoken as-is). */
export function formatBriefFactsForNarration(options: {
  boardLines: string[];
  autonomySpoken: string;
  unreadCount?: number;
  offerMailPreview: boolean;
}): string {
  const lines = [
    'BOARD:',
    ...(options.boardLines.length > 0
      ? options.boardLines.map((l) => `- ${l}`)
      : ['- (no board metrics available)']),
    'AUTONOMY:',
    `- ${options.autonomySpoken}`,
  ];
  if (options.offerMailPreview && options.unreadCount !== undefined) {
    lines.push('MAIL:', `- ${String(options.unreadCount)} unread — offer to show them`);
  }
  lines.push('CLOSE:', `- ${closingBriefOffer(options)}`);
  return lines.join('\n');
}

function speakConcept(
  concept: StatsConcept,
  metric: StatsMetric,
  cmp: StatsComparison | undefined,
): string {
  const n = metric.valueNum!;
  const vs = vsClause(cmp);
  switch (concept.id) {
    case 'bookings':
      if (metric.key.startsWith('bookings.created.')) {
        return `${formatCount(n)} bookings created ${windowWord(metric.window)}${vs}.`;
      }
      return `${formatCount(n)} bookings ${windowWord(metric.window)}${vs}.`;
    case 'revenue':
      return `Revenue ${formatMoney(n)} ${windowWord(metric.window)}${vs}.`;
    case 'payments':
      return n > 0
        ? `${formatCount(n)} failed payments ${windowWord(metric.window)}${vs}.`
        : `No failed payments ${windowWord(metric.window)}.`;
    case 'reliability':
      return n > 0
        ? `${formatCount(n)} new Sentry issues ${windowWord(metric.window)}${vs}.`
        : `No new Sentry issues ${windowWord(metric.window)}.`;
    case 'support':
      return metric.window === 'point' || metric.key.includes('unread')
        ? `${formatCount(n)} unread in support.`
        : `${formatCount(n)} mail ${windowWord(metric.window)}${vs}.`;
    case 'stores':
      return `${concept.title}: ${formatCount(n)}${vs}.`;
    default:
      return `${metric.label ?? concept.title}: ${formatCount(n)}${vs}.`;
  }
}

function windowWord(window: StatsMetric['window']): string {
  switch (window) {
    case 'day':
      return 'today';
    case 'week':
      return 'this week';
    case 'month':
      return 'this month';
    case 'prior_day':
      return 'yesterday';
    default:
      return '';
  }
}

function vsClause(cmp: StatsComparison | undefined): string {
  if (!cmp || cmp.deltaPct === null || !Number.isFinite(cmp.deltaPct)) return '';
  const abs = Math.abs(Math.round(cmp.deltaPct));
  if (abs === 0) return '';
  const dir = cmp.deltaPct > 0 ? 'up' : 'down';
  const label =
    cmp.baselineLabel === 'yesterday'
      ? 'yesterday'
      : cmp.baselineLabel === 'prior_week'
        ? 'last week'
        : 'last month';
  return `, ${dir} ${String(abs)}% vs ${label}`;
}

function formatCount(n: number): string {
  if (Math.abs(n) >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (Number.isInteger(n)) return String(n);
  return String(Math.round(n * 10) / 10);
}

function formatMoney(n: number): string {
  return `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}
