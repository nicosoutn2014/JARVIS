export interface AppleReviewsResult {
  newSinceBrief: number;
  fetched: number;
  timestamps: number[];
  error?: string;
}

/**
 * Fetch App Store customer reviews sorted by newest; stop once past sinceBrief.
 */
export async function fetchAppleReviews(options: {
  token: string;
  appId: string;
  sinceBriefMs: number;
  signal?: AbortSignal;
  maxPages?: number;
}): Promise<AppleReviewsResult> {
  const maxPages = options.maxPages ?? 3;
  let nextUrl: string | null =
    `https://api.appstoreconnect.apple.com/v1/apps/${encodeURIComponent(options.appId)}/customerReviews?limit=200&sort=-createdDate`;
  let newSinceBrief = 0;
  let fetched = 0;
  let page = 0;
  const timestamps: number[] = [];

  while (nextUrl && page < maxPages) {
    page += 1;
    const res = await fetch(nextUrl, {
      headers: {
        Authorization: `Bearer ${options.token}`,
        Accept: 'application/json',
      },
      ...(options.signal ? { signal: options.signal } : {}),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return {
        newSinceBrief,
        fetched,
        timestamps,
        error: `asc_reviews_${String(res.status)}:${body.slice(0, 160)}`,
      };
    }
    const json = (await res.json()) as {
      data?: Array<{ attributes?: { createdDate?: string } }>;
      links?: { next?: string };
    };
    const rows = Array.isArray(json.data) ? json.data : [];
    let pastWindow = false;
    for (const row of rows) {
      fetched += 1;
      const created = row.attributes?.createdDate;
      if (typeof created !== 'string') continue;
      const ms = Date.parse(created);
      if (!Number.isFinite(ms)) continue;
      timestamps.push(ms);
      if (ms >= options.sinceBriefMs) newSinceBrief += 1;
      else pastWindow = true;
    }
    if (pastWindow) break;
    nextUrl = typeof json.links?.next === 'string' ? json.links.next : null;
  }

  return { newSinceBrief, fetched, timestamps };
}

/** Public iTunes lookup — rating count (not downloads), useful as a reach proxy. */
export async function fetchAppleRatingCount(options: {
  appId: string;
  signal?: AbortSignal;
}): Promise<{ ratingCount?: number; error?: string }> {
  const url = `https://itunes.apple.com/lookup?id=${encodeURIComponent(options.appId)}`;
  const res = await fetch(url, {
    ...(options.signal ? { signal: options.signal } : {}),
  });
  if (!res.ok) {
    return { error: `itunes_${String(res.status)}` };
  }
  const json = (await res.json()) as {
    results?: Array<{ userRatingCount?: number }>;
  };
  const count = json.results?.[0]?.userRatingCount;
  return typeof count === 'number' ? { ratingCount: count } : { ratingCount: 0 };
}
