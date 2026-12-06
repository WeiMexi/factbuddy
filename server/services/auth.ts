import { createHmac, timingSafeEqual } from 'node:crypto';
import { Router, type Request } from 'express';
import type { AuthUser } from '../../src/types/factbuddy';
import { record } from './zhihu';

const origin = 'https://openapi.zhihu.com';
const unauthenticated = { authenticated: false };
const defaultLifetime = 3_600;
const errorPath = (error: string) => `/?auth_error=${error}`;

interface AuthConfig {
  appId?: string;
  appKey?: string;
  redirectUri?: string;
  cookieName?: string;
  jwtSecret?: string;
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function exactHttpUrl(value: string) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.hash ? url : undefined;
  } catch {
    return undefined;
  }
}

function payloads(input: unknown) {
  const root = record(input);
  return [root, record(root.Data), record(root.data)];
}

function profile(input: unknown, secrets: string[]): AuthUser | undefined {
  for (const data of payloads(input)) {
    const name = [data.name, data.nickname, data.user_name, data.fullname].map(text).find(Boolean);
    if (!name || secrets.some(secret => name.includes(secret))) continue;
    const avatar = [data.avatar_url, data.avatar, data.head_url, data.avatar_path].map(text)
      .find(value => value && !secrets.some(secret => value.includes(secret)) && exactHttpUrl(value));
    return { name: name.slice(0, 100), avatar: avatar ?? '' };
  }
}

export function createAuthRouter(config: AuthConfig = {
  appId: process.env.ZHIHU_OAUTH_APP_ID,
  appKey: process.env.ZHIHU_OAUTH_APP_KEY,
  redirectUri: process.env.ZHIHU_OAUTH_REDIRECT_URI,
  cookieName: process.env.SESSION_COOKIE_NAME,
  jwtSecret: process.env.SESSION_JWT_SECRET,
}, request: typeof fetch = fetch, now = Date.now) {
  const router = Router();
  const appId = text(config.appId);
  const appKey = text(config.appKey);
  const redirectUri = config.redirectUri ?? '';
  const callbackUrl = redirectUri === redirectUri.trim() ? exactHttpUrl(redirectUri) : undefined;
  const signingKey = config.jwtSecret?.trim() ?? '';
  const configured = Boolean(appId && appKey && callbackUrl && Buffer.byteLength(signingKey) >= 32);
  const configuredCookieName = text(config.cookieName);
  const cookieName = /^[!#$%&'*+.^_`|~\w-]+$/.test(configuredCookieName) ? configuredCookieName : 'factbuddy_sid';
  const options = (req: Request) => ({
    httpOnly: true, sameSite: 'lax' as const, path: '/',
    secure: req.secure || callbackUrl?.protocol === 'https:',
  });
  const sessionId = (req: Request) => {
    for (const pair of req.headers.cookie?.split(';') ?? []) {
      const [key, value] = pair.trim().split('=');
      if (key === cookieName && /^[A-Za-z0-9_.-]{12,3500}$/.test(value ?? '')) return value;
    }
    return '';
  };
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const signature = (payload: string) => createHmac('sha256', signingKey).update(payload).digest();
  function sign(user: AuthUser, expiresAt: number) {
    const payload = header + '.' + Buffer.from(JSON.stringify({ iss: 'factbuddy', exp: Math.floor(expiresAt / 1000), user })).toString('base64url');
    return payload + '.' + signature(payload).toString('base64url');
  }
  function verify(token: string) {
    if (!configured) return;
    const [alg, payload, mac, extra] = token.split('.');
    if (alg !== header || !payload || !mac || extra !== undefined) return;
    const supplied = Buffer.from(mac, 'base64url');
    const expected = signature(alg + '.' + payload);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return;
    try {
      const data = record(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')));
      if (data.iss === 'factbuddy' && typeof data.exp === 'number' && data.exp * 1000 > now()) return profile(data.user, []);
    } catch { /* Invalid sessions are unauthenticated. */ }
  }

  router.use((_req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    next();
  });

  router.get('/login', (_req, res) => {
    if (!configured) return res.redirect(errorPath('not_configured'));
    return res.redirect(`${origin}/authorize?redirect_uri=${encodeURIComponent(redirectUri)}&app_id=${encodeURIComponent(appId)}&response_type=code`);
  });

  router.get('/callback', async (req, res) => {
    const code = text(req.query.authorization_code) || text(req.query.code);
    if (!code) return res.redirect(errorPath('missing_code'));
    if (!configured) return res.redirect(errorPath('not_configured'));

    let accessToken: string;
    let expiresAt: number;
    try {
      const tokenResponse = await request(`${origin}/access_token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          app_id: appId, app_key: appKey, grant_type: 'authorization_code', redirect_uri: redirectUri, code,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      if (!tokenResponse.ok) {
        await tokenResponse.body?.cancel();
        return res.redirect(errorPath('token_exchange_failed'));
      }
      const data = payloads(await tokenResponse.json());
      const token = data.find(value => text(value.access_token));
      accessToken = text(token?.access_token);
      const rawLifetime = token?.expires_in ?? data[0].expires_in;
      const lifetime = typeof rawLifetime === 'number' || text(rawLifetime) ? Number(rawLifetime) : defaultLifetime;
      expiresAt = now() + lifetime * 1000;
      if (!accessToken || !Number.isFinite(expiresAt) || expiresAt <= now()) {
        return res.redirect(errorPath('token_exchange_failed'));
      }
    } catch {
      return res.redirect(errorPath('token_exchange_failed'));
    }

    try {
      const userResponse = await request(`${origin}/user`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      if (!userResponse.ok) {
        await userResponse.body?.cancel();
        return res.redirect(errorPath('profile_failed'));
      }
      const info: unknown = await userResponse.json();
      const businessCode = record(info).code ?? record(info).Code;
      const user = businessCode === undefined || [0, 20000, '0', '20000'].includes(businessCode as number | string)
        ? profile(info, [accessToken, appKey]) : undefined;
      const timestamp = now();
      if (!user || expiresAt <= timestamp) return res.redirect(errorPath('profile_failed'));
      expiresAt = Math.min(expiresAt, timestamp + defaultLifetime * 1000);
      res.cookie(cookieName, sign(user, expiresAt), { ...options(req), maxAge: expiresAt - timestamp });
      return res.redirect('/');
    } catch {
      return res.redirect(errorPath('profile_failed'));
    }
  });

  router.get('/me', (req, res) => {
    const token = sessionId(req);
    const user = verify(token);
    if (user) return res.json({ authenticated: true, user });
    if (token) res.clearCookie(cookieName, options(req));
    return res.json(unauthenticated);
  });

  router.post('/logout', (req, res) => {
    res.clearCookie(cookieName, options(req));
    return res.json(unauthenticated);
  });

  return router;
}
