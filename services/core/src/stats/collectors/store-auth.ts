import { readFile } from 'node:fs/promises';
import { SignJWT, importPKCS8 } from 'jose';

export interface GoogleServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

/** Resolve secret that may be inline PEM/JSON or an absolute path to a file. */
export async function resolveSecretMaterial(value: string): Promise<string> {
  const trimmed = value.trim();
  if (
    trimmed.startsWith('{') ||
    trimmed.startsWith('-----BEGIN') ||
    !trimmed.includes('/')
  ) {
    return trimmed.replace(/\\n/g, '\n');
  }
  return (await readFile(trimmed, 'utf8')).trim();
}

export async function loadGoogleServiceAccount(
  raw: string,
): Promise<GoogleServiceAccount> {
  const text = await resolveSecretMaterial(raw);
  const parsed = JSON.parse(text) as unknown;
  if (!parsed || typeof parsed !== 'object') throw new Error('invalid_google_sa_json');
  const email = Reflect.get(parsed, 'client_email');
  const key = Reflect.get(parsed, 'private_key');
  if (typeof email !== 'string' || typeof key !== 'string') {
    throw new Error('invalid_google_sa_json');
  }
  const tokenUri = Reflect.get(parsed, 'token_uri');
  return {
    client_email: email,
    private_key: key.replace(/\\n/g, '\n'),
    ...(typeof tokenUri === 'string' ? { token_uri: tokenUri } : {}),
  };
}

const PLAY_SCOPES = [
  'https://www.googleapis.com/auth/androidpublisher',
  'https://www.googleapis.com/auth/playdeveloperreporting',
].join(' ');

export async function googleAccessToken(
  sa: GoogleServiceAccount,
  signal?: AbortSignal,
): Promise<string> {
  const key = await importPKCS8(sa.private_key, 'RS256');
  const now = Math.floor(Date.now() / 1000);
  const assertion = await new SignJWT({
    scope: PLAY_SCOPES,
  })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(sa.client_email)
    .setAudience(sa.token_uri ?? 'https://oauth2.googleapis.com/token')
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key);

  const tokenUrl = sa.token_uri ?? 'https://oauth2.googleapis.com/token';
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });
  const res = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`google_token_${String(res.status)}:${text.slice(0, 160)}`);
  }
  const json = (await res.json()) as { access_token?: string };
  if (typeof json.access_token !== 'string' || !json.access_token) {
    throw new Error('google_token_missing');
  }
  return json.access_token;
}

export async function appStoreConnectToken(options: {
  keyId: string;
  issuerId: string;
  privateKeyPem: string;
}): Promise<string> {
  const pem = options.privateKeyPem.includes('BEGIN')
    ? options.privateKeyPem
    : await resolveSecretMaterial(options.privateKeyPem);
  const key = await importPKCS8(pem.replace(/\\n/g, '\n'), 'ES256');
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: options.keyId, typ: 'JWT' })
    .setIssuer(options.issuerId)
    .setAudience('appstoreconnect-v1')
    .setIssuedAt(now)
    .setExpirationTime(now + 15 * 60)
    .sign(key);
}
