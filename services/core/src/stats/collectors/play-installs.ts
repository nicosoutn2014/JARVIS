/** Parse public Play Store listing HTML for the Downloads KPI. */
export function parsePlayInstallsFromHtml(html: string): {
  value: number;
  display: string;
} | undefined {
  // Embedded payload: ["1,000+",1000,1561,"1K+"]
  const embedded = html.match(
    /\["((?:\d{1,3},)*\d+)\+",\s*(\d+),\s*(\d+),\s*"(\d+K?\+)"\]/,
  );
  if (embedded) {
    const floor = Number(embedded[2]);
    const mid = Number(embedded[3]);
    const display = embedded[4] ?? embedded[1] ?? 'downloads';
    if (Number.isFinite(floor) && floor > 0) {
      const value = Number.isFinite(mid) && mid >= floor ? mid : floor;
      return { value, display };
    }
  }

  const visible = html.match(/>(\d+K\+)<\/div>\s*<div[^>]*>\s*Downloads\s*</i);
  if (visible?.[1]) {
    const display = visible[1];
    const n = Number(display.replace(/K\+/i, '')) * 1000;
    if (Number.isFinite(n) && n > 0) return { value: n, display };
  }

  return undefined;
}

export async function fetchPlayInstallEstimate(options: {
  packageName: string;
  signal?: AbortSignal;
}): Promise<{ value?: number; display?: string; error?: string }> {
  const url = `https://play.google.com/store/apps/details?id=${encodeURIComponent(options.packageName)}&hl=en&gl=us`;
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      ...(options.signal ? { signal: options.signal } : {}),
    });
    if (!res.ok) return { error: `play_listing_${String(res.status)}` };
    const html = await res.text();
    const parsed = parsePlayInstallsFromHtml(html);
    if (!parsed) return { error: 'play_listing_parse' };
    return { value: parsed.value, display: parsed.display };
  } catch (err: unknown) {
    return { error: err instanceof Error ? err.message : 'play_listing_failed' };
  }
}
