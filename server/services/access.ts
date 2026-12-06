import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { Request, RequestHandler, Response } from 'express';

const minute = 60_000;
const day = 24 * 60 * minute;
const timezoneOffset = 8 * 60 * minute;
const cookieNames = { public: 'factbuddy_review', judge: 'factbuddy_judge' } as const;
const maxTrackedIps = 50_000;

export type AccessReason = 'ip_rate_limited' | 'session_rate_limited' | 'quota_exceeded' | 'concurrency_busy';
type Pool = 'public' | 'judge';
type Session = { id: string; pool: Pool; expiresAt: number };
type Window = { count: number; until: number };
type Usage = { points: number; active: number; day: number };
type Reservation = { release: () => void } | { reason: AccessReason; retryAfter?: number };

export function positiveInteger(value: string | undefined, fallback: number, max = Number.MAX_SAFE_INTEGER) {
  if (!value?.trim()) return fallback;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 && number <= max ? number : fallback;
}

export function configuredTrustProxy(value = ''): false | number | string[] {
  const setting = value.trim();
  if (!setting || setting === 'false' || setting === '0') return false;
  if (/^[1-9]\d*$/.test(setting) && Number.isSafeInteger(Number(setting))) return Number(setting);
  const ranges = setting.split(',').map(entry => entry.trim());
  if (ranges.every(range => {
    if (['loopback', 'linklocal', 'uniquelocal'].includes(range)) return true;
    const [address, bits, ...extra] = range.split('/');
    const version = isIP(address);
    if (!version || extra.length || address.includes('%')) return false;
    // Use plain IPv4 notation for IPv4-mapped proxy addresses.
    if (version === 6 && new URL('http://[' + address + ']/').hostname.startsWith('[::ffff:')) return false;
    return bits === undefined || (/^\d+$/.test(bits) && Number(bits) > 0 && Number(bits) <= (version === 4 ? 32 : 128));
  })) return ranges;
  throw new Error('TRUST_PROXY 必须为 false、受信跳数或受信 IP/子网列表。');
}

function sameSecret(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function secondsUntil(target: number, now: number) {
  return Math.max(1, Math.ceil((target - now) / 1000));
}

export function createAccess(env: NodeJS.ProcessEnv = process.env, clock = Date.now) {
  const secret = env.SESSION_SECRET?.trim() || randomBytes(32);
  const judgeToken = env.JUDGE_TOKEN?.trim() || '';
  const judgeLifetime = positiveInteger(env.JUDGE_SESSION_TTL_SECONDS, 14_400, 604_800) * 1000;
  const ipLimit = positiveInteger(env.RATE_LIMIT_IP_PER_MIN, 120);
  const publicMinuteLimit = positiveInteger(env.RATE_LIMIT_SESSION_PER_MIN, 5);
  const publicParallel = positiveInteger(env.RATE_LIMIT_SESSION_CONCURRENT, 1);
  const poolLimits = {
    public: { daily: positiveInteger(env.RATE_LIMIT_PUBLIC_DAILY_POINTS, 300),
      parallel: positiveInteger(env.RATE_LIMIT_PUBLIC_CONCURRENT, 6), perSession: positiveInteger(env.RATE_LIMIT_SESSION_DAILY_POINTS, 12) },
    judge: { daily: positiveInteger(env.RATE_LIMIT_JUDGE_DAILY_POINTS, 150),
      parallel: positiveInteger(env.RATE_LIMIT_JUDGE_CONCURRENT, 2), perSession: positiveInteger(env.RATE_LIMIT_JUDGE_SESSION_DAILY_POINTS, 40) },
  };
  const ips = new Map<string, Window>();
  const minutes = new Map<string, Window>();
  const sessions = new Map<string, Usage>();
  const pools: Record<Pool, Usage> = { public: { points: 0, active: 0, day: -1 }, judge: { points: 0, active: 0, day: -1 } };
  let lastSweep = -Infinity;
  let lastDay = -1;
  const dayAt = (now: number) => Math.floor((now + timezoneOffset) / day);

  function advance(now: number) {
    const today = dayAt(now);
    if (today !== lastDay) {
      for (const state of Object.values(pools)) { state.points = 0; state.day = today; }
      for (const [key, state] of sessions) if (!state.active) sessions.delete(key);
      lastDay = today;
    }
    if (now - lastSweep >= minute) {
      for (const map of [ips, minutes]) {
        for (const [key, state] of map) if (state.until <= now) map.delete(key);
      }
      lastSweep = now;
    }
    return today;
  }

  function signature(value: string, pool: Pool) {
    return createHmac('sha256', secret).update(pool === 'judge' ? 'judge:' + judgeToken + '\0' : 'public\0')
      .update(value).digest('base64url');
  }

  function read(req: Request, expectedPool: Pool): Session | undefined {
    const cookieName = cookieNames[expectedPool];
    const value = req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(cookieName + '='))
      ?.slice(cookieName.length + 1);
    const fields = value?.match(/^([\w-]{24})\.(public|judge)\.(\d{1,15})\.([\w-]{43})$/);
    if (!fields) return;
    const [, id, label, expires, mac] = fields;
    const pool = label as Pool;
    const expiresAt = Number(expires);
    if (pool !== expectedPool || expiresAt <= clock() || (pool === 'judge' && !judgeToken)
      || !sameSecret(mac, signature(id + '.' + pool + '.' + expires, pool))) return;
    return { id, pool, expiresAt };
  }

  function issue(req: Request, res: Response, pool: Pool, id = randomBytes(18).toString('base64url')): Session {
    const maxAge = pool === 'judge' ? judgeLifetime : 7 * day;
    const expiresAt = clock() + maxAge;
    const value = id + '.' + pool + '.' + expiresAt;
    res.cookie(cookieNames[pool], value + '.' + signature(value, pool), {
      httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/', maxAge,
    });
    return { id, pool, expiresAt };
  }

  function consumeIp(req: Request) {
    const now = clock();
    advance(now);
    const key = req.ip ?? req.socket.remoteAddress ?? 'unknown';
    let entry = ips.get(key);
    if (!entry || entry.until <= now) {
      if (!entry && ips.size >= maxTrackedIps) return 60;
      entry = { count: 0, until: now + minute };
      ips.set(key, entry);
    }
    if (entry.count >= ipLimit) return secondsUntil(entry.until, now);
    entry.count++;
  }

  const beforeBody: RequestHandler = (req, res, next) => {
    const retry = consumeIp(req);
    if (!retry) return next();
    res.set('Retry-After', String(retry));
    fallbackHeaders(res, 'ip_rate_limited');
    res.status(429).json({ code: 'ip_rate_limited', error: '当前访问过于频繁，请稍后再试。' });
  };

  const judgeEntry: RequestHandler = (req, res, next) => {
    const params = new URLSearchParams(req.originalUrl.split('?').slice(1).join('?'));
    if (!params.has('judge')) return next();
    const values = params.getAll('judge');
    params.delete('judge');
    const retry = consumeIp(req);
    if (!retry && judgeToken && values.length === 1 && sameSecret(values[0], judgeToken)) {
      const visit = read(req, 'public') ?? issue(req, res, 'public', read(req, 'judge')?.id);
      issue(req, res, 'judge', visit.id);
    }
    if (retry) res.set('Retry-After', String(retry));
    const query = params.toString();
    const location = (req.path === '/' ? '/' : '/app') + (query ? '?' + query : '');
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).location(location).status(302).end();
  };

  const getSession = (req: Request, res: Response) => read(req, 'judge') ?? read(req, 'public') ?? issue(req, res, 'public');
  const sessionKey = (session: Session) => session.pool + ':' + session.id;

  function describe(session: Session) {
    const today = advance(clock());
    const state = sessions.get(sessionKey(session));
    const used = state?.day === today ? state.points : 0;
    const limit = poolLimits[session.pool].perSession;
    return { pool: session.pool, limit, remaining: limit - used };
  }

  function reserve(session: Session, points: number): Reservation {
    const now = clock();
    const today = advance(now);
    const key = sessionKey(session);
    const pool = pools[session.pool];
    const state = sessions.get(key) ?? { active: 0, points: 0, day: today };
    if (state.day !== today) { state.day = today; state.points = 0; }
    const limits = poolLimits[session.pool];
    if (state.points + points > limits.perSession || pool.points + points > limits.daily) {
      return { reason: 'quota_exceeded', retryAfter: secondsUntil((today + 1) * day - timezoneOffset, now) };
    }
    if (pool.active >= limits.parallel || (session.pool === 'public' && state.active >= publicParallel)) {
      return { reason: 'concurrency_busy' };
    }
    if (session.pool === 'public') {
      let entry = minutes.get(key);
      if (!entry || entry.until <= now) entry = { count: 0, until: now + minute };
      if (entry.count >= publicMinuteLimit) return { reason: 'session_rate_limited', retryAfter: secondsUntil(entry.until, now) };
      entry.count++;
      minutes.set(key, entry);
    }
    state.points += points;
    state.active++;
    sessions.set(key, state);
    pool.points += points;
    pool.active++;
    return { release: () => { state.active--; pool.active--; } };
  }

  return { beforeBody, judgeEntry, getSession, describe, reserve };
}

export function fallbackHeaders(res: Response, reason: string) {
  res.set({ 'X-FactBuddy-Mode': 'fallback', 'X-FactBuddy-Fallback-Reason': reason });
}
