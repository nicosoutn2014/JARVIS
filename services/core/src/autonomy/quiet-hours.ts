import type { AutonomyConfig } from '../stats/config.js';

/** True when local hour (0–23) falls inside quiet hours window (may wrap midnight). */
export function inQuietHours(
  localHour: number,
  quiet: AutonomyConfig['quietHours'],
): boolean {
  const { start, end } = quiet;
  if (start === end) return false;
  if (start < end) return localHour >= start && localHour < end;
  // wraps midnight e.g. 22 → 8
  return localHour >= start || localHour < end;
}

/** Local wall-clock parts in an IANA timezone. */
export function localClockParts(
  timeZone: string,
  now = new Date(),
): { hour: number; minute: number; ymd: string; hm: string } {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(now).filter((p) => p.type !== 'literal').map((p) => [p.type, p.value]),
  ) as Record<string, string>;
  const ymd = `${parts['year']}-${parts['month']}-${parts['day']}`;
  const hour = Number(parts['hour'] ?? 0);
  const minute = Number(parts['minute'] ?? 0);
  const hm = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  return { hour, minute, ymd, hm };
}

export function canUnsolicitedBrief(options: {
  lastUnsolicitedBriefAt: string | null;
  maxHours: number;
  hasP0Unbriefed: boolean;
  now?: Date;
}): boolean {
  if (options.hasP0Unbriefed) return true;
  if (!options.lastUnsolicitedBriefAt) return true;
  const last = Date.parse(options.lastUnsolicitedBriefAt);
  if (!Number.isFinite(last)) return true;
  const maxMs = options.maxHours * 60 * 60 * 1000;
  return (options.now ?? new Date()).getTime() - last >= maxMs;
}
