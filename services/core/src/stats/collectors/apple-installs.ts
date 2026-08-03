import { gunzipSync } from 'node:zlib';

/**
 * Sum Units from App Store Connect Sales YEARLY SUMMARY for our Apple ID.
 * Requires Finance-capable key + vendor number (Payments and Financial Reports).
 */
export async function fetchAppleSalesUnits(options: {
  token: string;
  vendorNumber: string;
  appleId: string;
  years?: number[];
  signal?: AbortSignal;
}): Promise<{ value?: number; error?: string }> {
  const years =
    options.years ??
    (() => {
      const y = new Date().getUTCFullYear();
      return [y, y - 1, y - 2];
    })();

  let total = 0;
  let any = false;
  let lastError: string | undefined;

  for (const year of years) {
    const url = new URL('https://api.appstoreconnect.apple.com/v1/salesReports');
    url.searchParams.set('filter[frequency]', 'YEARLY');
    url.searchParams.set('filter[reportDate]', String(year));
    url.searchParams.set('filter[reportSubType]', 'SUMMARY');
    url.searchParams.set('filter[reportType]', 'SALES');
    url.searchParams.set('filter[vendorNumber]', options.vendorNumber);

    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${options.token}` },
      ...(options.signal ? { signal: options.signal } : {}),
    });
    if (res.status === 404) continue;
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      lastError = `asc_sales_${String(res.status)}:${body.slice(0, 120)}`;
      continue;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    let text: string;
    try {
      text = gunzipSync(buf).toString('utf8');
    } catch {
      text = buf.toString('utf8');
    }
    const lines = text.split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) continue;
    const header = lines[0]!.split('\t');
    const unitsIdx = header.indexOf('Units');
    const appleIdIdx = header.indexOf('Apple Identifier');
    const typeIdx = header.indexOf('Product Type Identifier');
    if (unitsIdx < 0 || appleIdIdx < 0) continue;
    for (const line of lines.slice(1)) {
      const cols = line.split('\t');
      if (cols[appleIdIdx] !== options.appleId) continue;
      // 1 = free/paid app download; 1F etc. variants — skip IAPs (typically 3F, …)
      const ptype = typeIdx >= 0 ? cols[typeIdx] ?? '' : '1';
      if (ptype && !/^1/.test(ptype)) continue;
      const units = Number(cols[unitsIdx] ?? 0);
      if (Number.isFinite(units)) {
        total += units;
        any = true;
      }
    }
  }

  if (!any) {
    return { error: lastError ?? 'asc_sales_empty' };
  }
  return { value: total };
}
