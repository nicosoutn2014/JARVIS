import { describe, expect, it, vi, afterEach } from 'vitest';
import { collectStores } from './stores.js';
import type { CollectorContext } from './types.js';
import { exportPKCS8, generateKeyPair } from 'jose';
import { writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function baseCtx(partial: Partial<CollectorContext> = {}): CollectorContext {
  return {
    projectRoot: '/tmp/project',
    config: {
      profile: 'clicknchef',
      timezone: 'America/Argentina/Buenos_Aires',
      metrics: [],
      sources: {
        play_store: { env: 'GOOGLE_PLAY_JSON', package: 'com.clicknchef' },
        app_store: { env: 'ASC_KEY_ID', appId: '6754898262' },
      },
    },
    secrets: {},
    sinceBriefAt: '2026-07-01T00:00:00.000Z',
    signal: new AbortController().signal,
    ...partial,
  };
}

describe('collectStores', () => {
  it('soft-fails when no store secrets and no package/estimate', async () => {
    const result = await collectStores(
      baseCtx({
        config: {
          profile: 'clicknchef',
          timezone: 'America/Argentina/Buenos_Aires',
          metrics: [],
          sources: {},
        },
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain('missing_secret');
  });

  it('counts Play + Apple reviews for calendar week', async () => {
    const { privateKey } = await generateKeyPair('RS256', { extractable: true });
    const pkcs8 = await exportPKCS8(privateKey);
    const dir = await mkdtemp(join(tmpdir(), 'jarvis-play-'));
    const saPath = join(dir, 'sa.json');
    await writeFile(
      saPath,
      JSON.stringify({
        type: 'service_account',
        client_email: 'sa@test.iam.gserviceaccount.com',
        private_key: pkcs8,
        token_uri: 'https://oauth2.googleapis.com/token',
      }),
    );

    const { privateKey: ecPriv } = await generateKeyPair('ES256', { extractable: true });
    const ecPem = await exportPKCS8(ecPriv);
    const p8Path = join(dir, 'AuthKey.p8');
    await writeFile(p8Path, ecPem);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('oauth2.googleapis.com/token')) {
          return new Response(JSON.stringify({ access_token: 'ya29.test' }), {
            status: 200,
          });
        }
        if (url.includes('androidpublisher') && url.includes('/reviews')) {
          return new Response(
            JSON.stringify({
              reviews: [
                {
                  comments: [
                    {
                      userComment: {
                        lastModified: { seconds: String(Math.floor(Date.now() / 1000)) },
                      },
                    },
                  ],
                },
                {
                  comments: [
                    {
                      userComment: {
                        lastModified: { seconds: '1600000000' },
                      },
                    },
                  ],
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.includes('playdeveloperreporting')) {
          return new Response(JSON.stringify({ rows: [] }), { status: 200 });
        }
        if (url.includes('appstoreconnect.apple.com') && url.includes('customerReviews')) {
          // Verify JWT shape was sent
          const auth = init?.headers && Reflect.get(init.headers as object, 'Authorization');
          expect(String(auth)).toMatch(/^Bearer /);
          return new Response(
            JSON.stringify({
              data: [
                { attributes: { createdDate: new Date().toISOString() } },
                { attributes: { createdDate: '2020-01-01T00:00:00Z' } },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.includes('itunes.apple.com/lookup')) {
          return new Response(
            JSON.stringify({ results: [{ userRatingCount: 42 }] }),
            { status: 200 },
          );
        }
        return new Response('unexpected ' + url, { status: 500 });
      }),
    );

    const result = await collectStores(
      baseCtx({
        secrets: {
          GOOGLE_PLAY_JSON: saPath,
          ASC_KEY_ID: 'KEYID',
          ASC_ISSUER_ID: 'issuer-uuid',
          ASC_PRIVATE_KEY: p8Path,
        },
      }),
    );

    expect(result.ok).toBe(true);
    const reviews = result.metrics.find((m) => m.key === 'app.reviews.week');
    expect(reviews?.valueNum).toBe(2); // 1 play + 1 apple in week window
    expect(result.metrics.find((m) => m.key === 'app.reviews.new')?.valueNum).toBe(2);
    expect(result.metrics.find((m) => m.key === 'app.ratings.apple.total')?.valueNum).toBe(42);
  });
});
