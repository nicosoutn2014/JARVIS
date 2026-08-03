export type StatsWindow = 'day' | 'week' | 'month';

export type BoardWindow =
  | 'day'
  | 'prior_day'
  | 'week'
  | 'prior_week'
  | 'month'
  | 'prior_month';

export const BOARD_WINDOWS: readonly BoardWindow[] = [
  'day',
  'prior_day',
  'week',
  'prior_week',
  'month',
  'prior_month',
] as const;

export const DEFAULT_BOARD_TZ = 'America/Argentina/Buenos_Aires';

/** Rolling windows (UTC) — kept for tests / legacy callers. */
export function rollingWindowStart(window: StatsWindow, now = new Date()): Date {
  const ms =
    window === 'day' ? 24 * 3_600_000 : window === 'week' ? 7 * 24 * 3_600_000 : 30 * 24 * 3_600_000;
  return new Date(now.getTime() - ms);
}

export function parseSinceBrief(iso: string | undefined, now = new Date()): Date {
  if (iso) {
    const ms = Date.parse(iso);
    if (Number.isFinite(ms)) return new Date(ms);
  }
  return rollingWindowStart('week', now);
}

export type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

export function getZonedParts(date: Date, timeZone: string): ZonedParts {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const map = new Map<string, string>();
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== 'literal') map.set(p.type, p.value);
  }
  return {
    year: Number(map.get('year')),
    month: Number(map.get('month')),
    day: Number(map.get('day')),
    hour: Number(map.get('hour')),
    minute: Number(map.get('minute')),
    second: Number(map.get('second')),
  };
}

/** Interpret a wall-clock datetime in `timeZone` as a UTC Instant. */
export function wallTimeToUtc(
  parts: {
    year: number;
    month: number;
    day: number;
    hour?: number;
    minute?: number;
    second?: number;
  },
  timeZone: string,
): Date {
  const hour = parts.hour ?? 0;
  const minute = parts.minute ?? 0;
  const second = parts.second ?? 0;
  let utc = Date.UTC(parts.year, parts.month - 1, parts.day, hour, minute, second);
  for (let i = 0; i < 4; i += 1) {
    const z = getZonedParts(new Date(utc), timeZone);
    const asZoned = Date.UTC(z.year, z.month - 1, z.day, z.hour, z.minute, z.second);
    const desired = Date.UTC(parts.year, parts.month - 1, parts.day, hour, minute, second);
    utc += desired - asZoned;
  }
  return new Date(utc);
}

function addCalendarDays(
  parts: { year: number; month: number; day: number },
  days: number,
): { year: number; month: number; day: number } {
  const utc = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return {
    year: utc.getUTCFullYear(),
    month: utc.getUTCMonth() + 1,
    day: utc.getUTCDate(),
  };
}

/** Monday-start week containing the zoned calendar day. */
function startOfWeekParts(parts: { year: number; month: number; day: number }): {
  year: number;
  month: number;
  day: number;
} {
  const utc = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const dow = utc.getUTCDay(); // 0=Sun … 6=Sat
  const mondayOffset = dow === 0 ? -6 : 1 - dow;
  return addCalendarDays(parts, mondayOffset);
}

/**
 * Half-open range [start, end) in UTC for a board calendar window.
 * Week = Mon–Sun in board TZ. Month = calendar month in board TZ.
 */
export function calendarWindowRange(
  window: BoardWindow,
  now = new Date(),
  timeZone: string = DEFAULT_BOARD_TZ,
): { start: Date; end: Date } {
  const z = getZonedParts(now, timeZone);
  const today = { year: z.year, month: z.month, day: z.day };
  const startOfToday = wallTimeToUtc({ ...today, hour: 0, minute: 0, second: 0 }, timeZone);
  const startOfTomorrow = wallTimeToUtc(
    { ...addCalendarDays(today, 1), hour: 0, minute: 0, second: 0 },
    timeZone,
  );

  if (window === 'day') {
    return { start: startOfToday, end: startOfTomorrow };
  }
  if (window === 'prior_day') {
    const yesterday = addCalendarDays(today, -1);
    return {
      start: wallTimeToUtc({ ...yesterday, hour: 0, minute: 0, second: 0 }, timeZone),
      end: startOfToday,
    };
  }

  const weekStartParts = startOfWeekParts(today);
  const weekStart = wallTimeToUtc(
    { ...weekStartParts, hour: 0, minute: 0, second: 0 },
    timeZone,
  );
  const nextWeekStart = wallTimeToUtc(
    { ...addCalendarDays(weekStartParts, 7), hour: 0, minute: 0, second: 0 },
    timeZone,
  );
  if (window === 'week') {
    return { start: weekStart, end: nextWeekStart };
  }
  if (window === 'prior_week') {
    const priorStartParts = addCalendarDays(weekStartParts, -7);
    return {
      start: wallTimeToUtc({ ...priorStartParts, hour: 0, minute: 0, second: 0 }, timeZone),
      end: weekStart,
    };
  }

  const monthStart = wallTimeToUtc(
    { year: today.year, month: today.month, day: 1, hour: 0, minute: 0, second: 0 },
    timeZone,
  );
  const nextMonth =
    today.month === 12
      ? { year: today.year + 1, month: 1, day: 1 }
      : { year: today.year, month: today.month + 1, day: 1 };
  const nextMonthStart = wallTimeToUtc({ ...nextMonth, hour: 0, minute: 0, second: 0 }, timeZone);
  if (window === 'month') {
    return { start: monthStart, end: nextMonthStart };
  }

  // prior_month
  const priorMonth =
    today.month === 1
      ? { year: today.year - 1, month: 12, day: 1 }
      : { year: today.year, month: today.month - 1, day: 1 };
  return {
    start: wallTimeToUtc({ ...priorMonth, hour: 0, minute: 0, second: 0 }, timeZone),
    end: monthStart,
  };
}

export function boardTimezone(configTimezone: string | undefined): string {
  return configTimezone && configTimezone.trim() !== ''
    ? configTimezone.trim()
    : DEFAULT_BOARD_TZ;
}

/** Mon–Sun short labels (es-AR board). */
export const WEEKDAY_LABELS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'] as const;

/**
 * Build 7 daily counts for the board calendar week [weekStart, weekStart+7d).
 * `countsByYmd` keys are `YYYY-MM-DD` in board TZ.
 */
export function buildWeekDayValues(
  countsByYmd: Map<string, number> | Record<string, number>,
  weekStart: Date,
  timeZone: string,
): number[] {
  const map =
    countsByYmd instanceof Map ? countsByYmd : new Map(Object.entries(countsByYmd));
  const startParts = getZonedParts(weekStart, timeZone);
  const values: number[] = [];
  for (let i = 0; i < 7; i += 1) {
    const day = addCalendarDays(
      { year: startParts.year, month: startParts.month, day: startParts.day },
      i,
    );
    const ymd = `${String(day.year)}-${String(day.month).padStart(2, '0')}-${String(day.day).padStart(2, '0')}`;
    values.push(map.get(ymd) ?? 0);
  }
  return values;
}
