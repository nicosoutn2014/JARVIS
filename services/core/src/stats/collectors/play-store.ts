export interface PlayReviewsResult {
  newSinceBrief: number;
  fetched: number;
  timestamps: number[];
  error?: string;
}

/**
 * List Play reviews (newest first is not guaranteed). Count comments with
 * lastModified >= sinceBrief. Only last-month reviews are typically available
 * via the Android Publisher reviews.list API.
 */
export async function fetchPlayReviews(options: {
  accessToken: string;
  packageName: string;
  sinceBriefMs: number;
  signal?: AbortSignal;
}): Promise<PlayReviewsResult> {
  const url = new URL(
    `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(options.packageName)}/reviews`,
  );
  url.searchParams.set('maxResults', '100');

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${options.accessToken}`,
      Accept: 'application/json',
    },
    ...(options.signal ? { signal: options.signal } : {}),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    return {
      newSinceBrief: 0,
      fetched: 0,
      timestamps: [],
      error: `play_reviews_${String(res.status)}:${body.slice(0, 160)}`,
    };
  }

  const json = (await res.json()) as {
    reviews?: Array<{
      comments?: Array<{
        userComment?: { lastModified?: { seconds?: string | number } };
      }>;
    }>;
  };
  const reviews = Array.isArray(json.reviews) ? json.reviews : [];
  let newSinceBrief = 0;
  const timestamps: number[] = [];
  for (const review of reviews) {
    const seconds = review.comments?.[0]?.userComment?.lastModified?.seconds;
    if (seconds === undefined || seconds === null) continue;
    const ms = Number(seconds) * 1000;
    if (!Number.isFinite(ms)) continue;
    timestamps.push(ms);
    if (ms >= options.sinceBriefMs) newSinceBrief += 1;
  }
  return { newSinceBrief, fetched: reviews.length, timestamps };
}

/**
 * Best-effort: query Play Developer Reporting crashRateMetricSet for distinctUsers
 * over the last 28 days as a rough reach signal — NOT lifetime downloads.
 * Returns undefined when the metric set is unavailable.
 */
export async function fetchPlayActiveUsers28d(options: {
  accessToken: string;
  packageName: string;
  signal?: AbortSignal;
}): Promise<{ value?: number; error?: string }> {
  const end = new Date();
  const start = new Date(end.getTime() - 28 * 86_400_000);
  const url = `https://playdeveloperreporting.googleapis.com/v1beta1/apps/${encodeURIComponent(options.packageName)}/crashRateMetricSet:query`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${options.accessToken}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      timelineSpec: {
        aggregationPeriod: 'DAILY',
        startTime: {
          year: start.getUTCFullYear(),
          month: start.getUTCMonth() + 1,
          day: start.getUTCDate(),
          timeZone: { id: 'America/Los_Angeles' },
        },
        endTime: {
          year: end.getUTCFullYear(),
          month: end.getUTCMonth() + 1,
          day: end.getUTCDate(),
          timeZone: { id: 'America/Los_Angeles' },
        },
      },
      metrics: ['distinctUsers'],
    }),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    return { error: `play_reporting_${String(res.status)}:${body.slice(0, 160)}` };
  }
  const json = (await res.json()) as {
    rows?: Array<{ metrics?: Array<{ metric?: string; decimalValue?: { value?: string } }> }>;
  };
  let max = 0;
  for (const row of json.rows ?? []) {
    for (const m of row.metrics ?? []) {
      if (m.metric !== 'distinctUsers') continue;
      const n = Number(m.decimalValue?.value ?? 0);
      if (Number.isFinite(n) && n > max) max = n;
    }
  }
  return { value: max };
}
