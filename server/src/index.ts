import express, { type ErrorRequestHandler, type Response, type RequestHandler } from 'express';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { evidenceQuery } from '../../shared/evidence';
import { offlineAnalyze, offlineChat } from '../../shared/review';
import { configuredTrustProxy, createAccess, fallbackHeaders, type AccessReason } from '../services/access';
import { createAuthRouter } from '../services/auth';
import { OptionalLlm } from '../services/llm';
import { ImageReviewError, readAnalyze, readChat, Reviewer } from '../services/reviewer';
import { ZhihuClient } from '../services/zhihu';

const projectRoot = resolve(__dirname, '../../../..');

function requestSignal(res: Response) {
  const controller = new AbortController();
  res.once('close', () => { if (!res.writableEnded) controller.abort(); });
  return controller.signal;
}

function sendReview(res: Response, result: { data: unknown; fallback?: string }) {
  if (result.fallback) fallbackHeaders(res, result.fallback);
  else { res.set('X-FactBuddy-Mode', 'model'); res.removeHeader('X-FactBuddy-Fallback-Reason'); }
  return res.json(result.data);
}

const imageErrors = {
  vision_not_configured: [503, '当前未配置截图识别模型。可以粘贴截图里的文字继续检测。'],
  upstream_timeout: [504, '截图识别超时。可以重试，或粘贴截图里的文字继续检测。'],
  invalid_model_output: [502, '这张截图暂未识别出可用文字。可以换一张清晰截图，或粘贴文字继续检测。'],
  upstream_unavailable: [502, '截图识别服务暂不可用。可以重试，或粘贴文字继续检测。'],
} as const;

export function createApp(
  zhihu = new ZhihuClient(process.env.ZHIHU_ACCESS_SECRET ?? ''),
  llm = new OptionalLlm(process.env.LLM_API_KEY, process.env.LLM_API_BASE_URL, process.env.LLM_MODEL),
  auth = createAuthRouter(),
  env = process.env,
) {
  const app = express();
  const reviewer = new Reviewer(llm, env);
  const access = createAccess(env);
  const index = resolve(projectRoot, 'client/dist/index.html');

  app.disable('x-powered-by');
  app.set('trust proxy', configuredTrustProxy(env.TRUST_PROXY));
  app.use((_req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' });
    next();
  });
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.use('/api/auth', auth);
  app.get('/api/health', (_req, res) => res.json({
    ok: true, app: 'factbuddy', model: llm.configured, visionTimeoutMs: reviewer.visionTimeout,
  }));

  app.post('/api/session', access.beforeBody, (req, res) => {
    const session = access.getSession(req, res);
    return res.json({ ...access.describe(session), visionTimeoutMs: reviewer.visionTimeout });
  });
  app.get('/api/evidence', async (req, res) => {
    const query = evidenceQuery(req.query.topic);
    if (!query) return res.status(400).json({ error: '未找到相应的经验话题。' });
    const source = (await zhihu.searchZhihu(query).catch(() => []))[0];
    return res.json(source ? { author: source.author.slice(0, 75), quote: source.text.slice(0, 270) } : {});
  });

  const limitReview: RequestHandler = (req, res, next) => {
    fallbackHeaders(res, 'invalid_input');
    access.beforeBody(req, res, next);
  };
  const accessErrors: Record<AccessReason, string> = {
    ip_rate_limited: '当前访问过于频繁',
    session_rate_limited: '本会话请求过于频繁',
    quota_exceeded: '今日在线试用额度已用完',
    concurrency_busy: '当前在线审阅繁忙',
  };

  app.post('/api/analyze', limitReview, express.json({ limit: '15mb', inflate: false }), async (req, res) => {
    const input = readAnalyze(req.body);
    if (!input) return res.status(400).json({ error: '请提供文字或不超过 5 MB 的 PNG/JPG 截图。' });
    const session = access.getSession(req, res);
    const configured = input.image ? llm.visionConfigured : llm.configured;
    const reservation = configured ? access.reserve(session, input.image ? 3 : 1) : undefined;
    if (reservation && 'reason' in reservation) {
      if (reservation.retryAfter) res.set('Retry-After', String(reservation.retryAfter));
      if (!input.image) return sendReview(res, { data: offlineAnalyze(input), fallback: reservation.reason });
      fallbackHeaders(res, reservation.reason);
      return res.status(reservation.reason === 'concurrency_busy' ? 503 : 429).json({
        code: reservation.reason, error: accessErrors[reservation.reason] + '。可以保留截图，粘贴文字继续检测。',
      });
    }
    try { return sendReview(res, await reviewer.analyze(input, requestSignal(res))); }
    catch (error) {
      if (!(error instanceof ImageReviewError)) throw error;
      const [status, message] = imageErrors[error.code];
      fallbackHeaders(res, error.code);
      return res.status(status).json({ code: error.code, error: message });
    } finally { reservation?.release(); }
  });

  app.post('/api/chat', limitReview, express.json({ limit: '180kb', inflate: false }), async (req, res) => {
    const input = readChat(req.body);
    if (!input) return res.status(400).json({ error: '请提供有效审阅稿和 1–1000 字的追问。' });
    const session = access.getSession(req, res);
    const reservation = llm.configured ? access.reserve(session, 1) : undefined;
    if (reservation && 'reason' in reservation) {
      if (reservation.retryAfter) res.set('Retry-After', String(reservation.retryAfter));
      return sendReview(res, { data: offlineChat(input), fallback: reservation.reason });
    }
    try { return sendReview(res, await reviewer.chat(input, requestSignal(res))); }
    finally { reservation?.release(); }
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: '接口不存在。' }));
  app.get(['/', '/app'], access.judgeEntry);
  if (existsSync(index)) {
    app.use(express.static(resolve(index, '..'), { index: false }));
    app.get(['/', '/app'], (_req, res) => res.sendFile(index));
  }

  const handleError: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) return next(error);
    const status = [400, 413, 415].includes(error.status) ? error.status : 500;
    if (status === 500 && res.get('X-FactBuddy-Mode')) fallbackHeaders(res, 'internal_error');
    return res.status(status).json({ error: status === 500 ? '服务暂时无法处理请求。' : '请求格式无效或超出大小限制。' });
  };
  app.use(handleError);
  return app;
}

if (require.main === module) {
  const envFile = resolve(projectRoot, '.env');
  if (existsSync(envFile)) loadEnvFile(envFile);
}
export const app = createApp();
if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const server = createServer(app);
  server.once('error', error => { console.error('FactBuddy listen error:', error.message); process.exitCode = 1; });
  server.listen(port, process.env.HOST || '0.0.0.0', () => {
    const address = server.address();
    if (address && typeof address === 'object') console.log('FactBuddy · http://localhost:' + address.port);
  });
}

