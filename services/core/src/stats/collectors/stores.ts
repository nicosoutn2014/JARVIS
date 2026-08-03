import type { StatsInsight, StatsMetric } from '@jarvis/contracts';
import type { CollectorContext, CollectorResult } from './types.js';
import { secretPresent } from '../secrets.js';
import {
  appStoreConnectToken,
  googleAccessToken,
  loadGoogleServiceAccount,
  resolveSecretMaterial,
} from './store-auth.js';
import { fetchAppleRatingCount, fetchAppleReviews } from './app-store.js';
import { fetchAppleSalesUnits } from './apple-installs.js';
import { fetchPlayInstallEstimate } from './play-installs.js';
import { fetchPlayActiveUsers28d, fetchPlayReviews } from './play-store.js';
import { boardTimezone, calendarWindowRange } from './mongo-windows.js';

/** App Store / Play Store reviews + download estimates. */
export async function collectStores(ctx: CollectorContext): Promise<CollectorResult> {
  const play = ctx.config.sources['play_store'] ?? {};
  const apple = ctx.config.sources['app_store'] ?? {};
  const playEnv = typeof play.env === 'string' ? play.env : 'GOOGLE_PLAY_JSON';
  const appleEnv = typeof apple.env === 'string' ? apple.env : 'ASC_KEY_ID';
  const packageName =
    (typeof play.package === 'string' && play.package) ||
    (secretPresent(ctx.secrets, playEnv) ? 'com.clicknchef' : '');
  const appleAppId =
    (typeof apple.appId === 'string' && apple.appId) ||
    ctx.secrets['ASC_APP_ID'] ||
    '';

  const hasPlay = secretPresent(ctx.secrets, playEnv);
  const hasApple =
    secretPresent(ctx.secrets, appleEnv) &&
    secretPresent(ctx.secrets, 'ASC_ISSUER_ID') &&
    secretPresent(ctx.secrets, 'ASC_PRIVATE_KEY');
  const canScrapePlay = Boolean(packageName);
  const hasAppleEstimate =
    typeof apple.downloadsEstimate === 'number' && apple.downloadsEstimate > 0;

  if (!hasPlay && !hasApple && !canScrapePlay && !hasAppleEstimate) {
    return {
      source: 'stores',
      ok: false,
      error: 'missing_secret:store_keys',
      metrics: [],
      insights: [
        {
          key: 'stores.unconfigured',
          severity: 'warn',
          message: `Store stats skipped — set ${playEnv} and/or ASC_KEY_ID + ASC_ISSUER_ID + ASC_PRIVATE_KEY.`,
        },
      ],
    };
  }

  const tz = boardTimezone(ctx.config.timezone);
  const now = new Date();
  const weekRange = calendarWindowRange('week', now, tz);
  const dayRange = calendarWindowRange('day', now, tz);
  const sinceWeekMs = weekRange.start.getTime();
  const sinceDayMs = dayRange.start.getTime();
  const metrics: StatsMetric[] = [];
  const insights: StatsInsight[] = [];
  const errors: string[] = [];
  let reviewsWeek = 0;
  let reviewsDay = 0;
  let anyOk = false;
  let playDownloads = 0;
  let appleDownloads = 0;

  if (hasPlay) {
    try {
      const sa = await loadGoogleServiceAccount(ctx.secrets[playEnv]!);
      const token = await googleAccessToken(sa, ctx.signal);
      const reviews = await fetchPlayReviews({
        accessToken: token,
        packageName,
        sinceBriefMs: sinceWeekMs,
        signal: ctx.signal,
      });
      if (reviews.error) {
        errors.push(reviews.error);
        insights.push({
          key: 'play.reviews_error',
          severity: 'warn',
          message: `Play reviews: ${reviews.error.slice(0, 200)}`,
        });
      } else {
        anyOk = true;
        reviewsWeek += reviews.newSinceBrief;
        for (const ms of reviews.timestamps) {
          if (ms >= sinceDayMs) reviewsDay += 1;
        }
      }

      const active = await fetchPlayActiveUsers28d({
        accessToken: token,
        packageName,
        signal: ctx.signal,
      });
      if (!active.error && typeof active.value === 'number') {
        anyOk = true;
        metrics.push({
          key: 'app.active_users.play.28d',
          label: 'Play distinct users (28d vitals)',
          valueNum: active.value,
          window: 'month',
          source: 'play_store',
        });
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'play_failed';
      errors.push(message);
      insights.push({
        key: 'play.error',
        severity: 'warn',
        message: `Play collect failed: ${message}`,
      });
    }
  }

  // Public Play listing — install bucket / estimate (no SA required).
  if (canScrapePlay) {
    const installs = await fetchPlayInstallEstimate({
      packageName,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
    if (!installs.error && typeof installs.value === 'number' && installs.value > 0) {
      anyOk = true;
      playDownloads = installs.value;
      metrics.push({
        key: 'app.downloads.play',
        label: `Play installs (${installs.display ?? 'listing'})`,
        valueNum: playDownloads,
        window: 'lifetime',
        source: 'play_store',
      });
    } else if (typeof play.downloadsEstimate === 'number' && play.downloadsEstimate > 0) {
      anyOk = true;
      playDownloads = play.downloadsEstimate;
      metrics.push({
        key: 'app.downloads.play',
        label: 'Play installs (estimate)',
        valueNum: playDownloads,
        window: 'lifetime',
        source: 'play_store',
      });
    }
  }

  let appleToken: string | undefined;
  if (hasApple) {
    try {
      if (!appleAppId) {
        errors.push('missing_asc_app_id');
        insights.push({
          key: 'apple.config',
          severity: 'warn',
          message: 'App Store needs sources.app_store.appId in stats.json.',
        });
      } else {
        const privateKeyRaw = ctx.secrets['ASC_PRIVATE_KEY']!;
        const privateKeyPem = privateKeyRaw.includes('BEGIN')
          ? privateKeyRaw.replace(/\\n/g, '\n')
          : await resolveSecretMaterial(privateKeyRaw);
        appleToken = await appStoreConnectToken({
          keyId: ctx.secrets['ASC_KEY_ID']!,
          issuerId: ctx.secrets['ASC_ISSUER_ID']!,
          privateKeyPem,
        });
        const reviews = await fetchAppleReviews({
          token: appleToken,
          appId: appleAppId,
          sinceBriefMs: sinceWeekMs,
          signal: ctx.signal,
        });
        if (reviews.error) {
          errors.push(reviews.error);
          insights.push({
            key: 'apple.reviews_error',
            severity: 'warn',
            message: `App Store reviews: ${reviews.error.slice(0, 200)}`,
          });
        } else {
          anyOk = true;
          reviewsWeek += reviews.newSinceBrief;
          for (const ms of reviews.timestamps) {
            if (ms >= sinceDayMs) reviewsDay += 1;
          }
        }

        const ratings = await fetchAppleRatingCount({
          appId: appleAppId,
          ...(ctx.signal ? { signal: ctx.signal } : {}),
        });
        if (!ratings.error && typeof ratings.ratingCount === 'number') {
          anyOk = true;
          metrics.push({
            key: 'app.ratings.apple.total',
            label: 'App Store ratings (total)',
            valueNum: ratings.ratingCount,
            window: 'lifetime',
            source: 'app_store',
          });
        }

        const vendor =
          ctx.secrets['ASC_VENDOR_NUMBER']?.trim() ||
          (typeof apple.vendorNumber === 'string' ? apple.vendorNumber.trim() : '');
        if (vendor && appleToken) {
          const sales = await fetchAppleSalesUnits({
            token: appleToken,
            vendorNumber: vendor,
            appleId: appleAppId,
            ...(ctx.signal ? { signal: ctx.signal } : {}),
          });
          if (!sales.error && typeof sales.value === 'number' && sales.value > 0) {
            anyOk = true;
            appleDownloads = sales.value;
            metrics.push({
              key: 'app.downloads.apple',
              label: 'App Store units (sales)',
              valueNum: appleDownloads,
              window: 'lifetime',
              source: 'app_store',
            });
          }
        }
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'apple_failed';
      errors.push(message);
      insights.push({
        key: 'apple.error',
        severity: 'warn',
        message: `App Store collect failed: ${message}`,
      });
    }
  }

  if (appleDownloads <= 0 && hasAppleEstimate) {
    anyOk = true;
    appleDownloads = Number(apple.downloadsEstimate);
    metrics.push({
      key: 'app.downloads.apple',
      label: 'App Store downloads (estimate)',
      valueNum: appleDownloads,
      window: 'lifetime',
      source: 'app_store',
    });
  }

  metrics.push(
    {
      key: 'app.reviews.week',
      label: 'New store reviews this week',
      valueNum: reviewsWeek,
      window: 'week',
      source: 'stores',
    },
    {
      key: 'app.reviews.day',
      label: 'New store reviews today',
      valueNum: reviewsDay,
      window: 'day',
      source: 'stores',
    },
    // Alias for HUD that looks up app.reviews.new
    {
      key: 'app.reviews.new',
      label: 'New store reviews this week',
      valueNum: reviewsWeek,
      window: 'week',
      source: 'stores',
    },
  );

  const downloadsTotal = playDownloads + appleDownloads;
  if (downloadsTotal > 0) {
    metrics.push({
      key: 'app.downloads.total',
      label: 'App downloads (Play + App Store)',
      valueNum: downloadsTotal,
      window: 'lifetime',
      source: 'stores',
    });
  }

  if (reviewsWeek > 0) {
    insights.push({
      key: 'stores.new_reviews',
      severity: reviewsWeek >= 3 ? 'alert' : 'ok',
      message: `${String(reviewsWeek)} new store review(s) this week.`,
    });
  }

  return {
    source: 'stores',
    ok: anyOk,
    ...(errors.length > 0 ? { error: errors.join('; ') } : {}),
    metrics,
    insights,
  };
}
