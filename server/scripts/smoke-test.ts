import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Duplex } from 'node:stream';
import { test } from 'node:test';
import { isRecord, locateIssues, offlineAnalyze } from '../../shared/review';
import { configuredTrustProxy, createAccess } from '../services/access';
import { createAuthRouter } from '../services/auth';
import { completionJson, OptionalLlm } from '../services/llm';
import { readAnalyze } from '../services/reviewer';
import { ZhihuClient } from '../services/zhihu';
import { createApp } from '../src/index';

const rawText = '实行弹性工作制不打卡，年底 16 薪起；试用期按八折，转正后再缴公积金。';
const png = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
const noProvider = () => new ZhihuClient('');

async function request(app: ReturnType<typeof createApp>, path: string, data?: unknown, cookie?: string,
  options: { wire?: string; headers?: string[]; peer?: string } = {}) {
  const method = data === undefined ? 'GET' : 'POST';
  const body = options.wire ?? (data === undefined ? '' : JSON.stringify(data));
  const headers = ['Host: factbuddy.test', 'Connection: close'];
  if (data !== undefined) headers.push('Content-Type: application/json', 'Content-Length: ' + Buffer.byteLength(body));
  if (cookie) headers.push('Cookie: ' + cookie);
  headers.push(...(options.headers ?? []));
  const server = createServer(app);
  return new Promise<{ status: number; header: (name: string) => string | undefined; cookies: () => string[]; json: () => unknown }>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const transport = new Duplex({
      read() {},
      write(chunk, _encoding, next) { chunks.push(Buffer.from(chunk)); next(); },
      final(next) {
        const wire = Buffer.concat(chunks).toString();
        const delimiter = wire.indexOf('\r\n\r\n');
        const [status, ...lines] = wire.slice(0, delimiter).split('\r\n');
        resolve({
          status: Number(status.split(' ')[1]),
          header: name => lines.find(line => line.toLowerCase().startsWith(name.toLowerCase() + ':'))?.slice(name.length + 1).trim(),
          cookies: () => lines.filter(line => line.toLowerCase().startsWith('set-cookie:')).map(line => line.slice(11).trim()),
          json: () => JSON.parse(wire.slice(delimiter + 4)) as unknown,
        });
        next();
      },
    });
    transport.on('error', reject);
    Object.defineProperty(transport, 'remoteAddress', { value: options.peer ?? '127.0.0.1' });
    server.emit('connection', transport);
    transport.push([method + ' ' + path + ' HTTP/1.1', ...headers, '', body].join('\r\n'));
  });
}

test('offline analysis produces exact non-overlapping original quotes', () => {
  const doc = offlineAnalyze({ rawText });
  const ranges = locateIssues(doc.rawText, doc.issues);
  assert.equal(doc.rawText, rawText);
  assert.ok(ranges.length >= 3);
  assert.equal(ranges.length, doc.issues.length);
  assert.ok(ranges.every((range, i) => range.item.quote === rawText.slice(range.start, range.end) && (i === 0 || ranges[i - 1].end <= range.start)));
  assert.ok(doc.issues.every(issue => !issue.zhihuQuote));
});

test('anonymous routes work without OAuth, model or database credentials', async () => {
  const app = createApp(noProvider(), new OptionalLlm(), createAuthRouter({}));
  assert.deepEqual((await request(app, '/api/auth/me')).json(), { authenticated: false });
  assert.deepEqual((await request(app, '/api/health')).json(), { ok: true, app: 'factbuddy', model: false, visionTimeoutMs: 20_000 });
  const result = await request(app, '/api/analyze', { title: '测试稿', rawText });
  assert.equal(result.status, 200);
  assert.equal(result.header('X-FactBuddy-Fallback-Reason'), 'no_key');
  const document = result.json();
  const response = await request(app, '/api/chat', { document, question: '第 02 条怎么问？', history: [] });
  assert.equal(response.status, 200);
  const reply = response.json() as { supplement: { relatedIssueIndex: number; script: string } };
  assert.equal(reply.supplement.relatedIssueIndex, 2);
  assert.ok(reply.supplement.script);
  assert.equal((await request(app, '/api/analyze', { rawText: '' })).status, 400);
  assert.equal((await request(app, '/api/hotlist')).status, 404);
});

test('image validation, image_url forwarding, transcription and quote validation', async () => {
  const image = { mimeType: 'image/png' as const, base64: png };
  assert.ok(readAnalyze({ rawText: '', image }));
  assert.equal(readAnalyze({ rawText: '', image: { ...image, mimeType: 'image/jpeg' } }), undefined);
  assert.equal(readAnalyze({ rawText: '', image: { ...image, base64: 'invalid' } }), undefined);
  let calls = 0;
  const model = new OptionalLlm('test-key', 'https://model.test/v1', 'vision', async (url, options) => {
    calls++;
    assert.equal(String(url), 'https://model.test/v1/chat/completions');
    const body = JSON.parse(String(options?.body));
    assert.equal(body.model, 'vision-model');
    assert.equal(body.messages[1].content[1].image_url.url, 'data:image/png;base64,' + png);
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      rawText: '原价 1999，拆封不退。', title: '商品截图', targetRole: '消费者', verdict: '先核验售后',
      issues: [
        { quote: '拆封不退', title: '售后条件模糊', truth: '请看订单页。', script: '是否可以开箱验货？' },
        { quote: '凭空新增', title: '错误示例内容', truth: '不会显示。', script: '不会显示。' },
      ],
    }) } }] });
  }, 'vision-model');
  const success = await request(createApp(noProvider(), model), '/api/analyze', { rawText: '', image });
  assert.equal(calls, 1);
  assert.equal(success.header('X-FactBuddy-Mode'), 'model');
  const actual = success.json() as { rawText: string; issues: Array<{ quote: string }> };
  assert.equal(actual.rawText, '原价 1999，拆封不退。');
  assert.deepEqual(actual.issues.map(issue => issue.quote), ['拆封不退']);
  const offline = await request(createApp(noProvider(), new OptionalLlm()), '/api/analyze', { rawText: '', image });
  assert.equal(offline.status, 503);
  assert.equal((offline.json() as { code: string }).code, 'vision_not_configured');
});

test('DeepSeek official URL variants route text and Base64 images with thinking disabled', async () => {
  const image = { mimeType: 'image/png' as const, base64: png };
  for (const base of ['https://api.deepseek.com', 'https://api.deepseek.com/v1', 'https://api.deepseek.com/v1/chat/completions/']) {
    const requests: Array<{ model: string; thinking: unknown; response_format?: unknown; messages: Array<{ content: unknown }> }> = [];
    const model = new OptionalLlm('test-key', base, 'deepseek-flash', async (url, options) => {
      assert.equal(String(url), 'https://api.deepseek.com/chat/completions');
      requests.push(JSON.parse(String(options?.body)));
      return Response.json({ choices: [{ message: { content: '{}' } }] });
    }, 'deepseek-flash', true);
    const input = { rawText };
    const options = { timeout: 1000, maxTokens: 512 };
    await model.json('分析', input, options);
    await model.json('分析图片', input, { ...options, image });
    assert.equal(requests.length, 2);
    for (const body of requests) {
      assert.equal(body.model, 'deepseek-flash');
      assert.deepEqual(body.thinking, { type: 'disabled' });
      assert.ok(!('enable_thinking' in body));
    }
    assert.equal(requests[0].messages[1].content, JSON.stringify(input));
    assert.ok(!('response_format' in requests[0]));
    assert.deepEqual(requests[1].response_format, { type: 'json_object' });
    assert.match(String(requests[1].messages[0].content), /"rawText":""/);
    assert.deepEqual(requests[1].messages[1].content, [
      { type: 'text', text: JSON.stringify(input) },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,' + png } },
    ]);
  }
});

test('thinking controls follow the official host or the model on the outgoing request', async () => {
  const requests: Array<{ thinking?: unknown; enable_thinking?: unknown }> = [];
  const fetcher: typeof fetch = async (_url, options) => {
    requests.push(JSON.parse(String(options?.body)));
    return Response.json({ choices: [{ message: { content: '{}' } }] });
  };
  const options = { timeout: 1000, maxTokens: 512 };
  const officialHost = new OptionalLlm('test-key', 'https://api.deepseek.com', 'model-alias', fetcher, '', true);
  const proxy = new OptionalLlm('test-key', 'https://model.test/v1', 'another-model', fetcher, 'DeepSeek-flash', true);
  const defaultThinking = new OptionalLlm('test-key', 'https://api.deepseek.com', 'deepseek-flash', fetcher, '', false);
  await officialHost.json('分析', { rawText }, options);
  await proxy.json('分析', { rawText }, options);
  await proxy.json('分析图片', {}, { ...options, image: { mimeType: 'image/png', base64: png } });
  await defaultThinking.json('分析', { rawText }, options);
  assert.equal(requests.length, 4);
  assert.deepEqual(requests[0].thinking, { type: 'disabled' });
  assert.ok(!('enable_thinking' in requests[0]));
  assert.equal(requests[1].enable_thinking, false);
  assert.ok(!('thinking' in requests[1]));
  assert.deepEqual(requests[2].thinking, { type: 'disabled' });
  assert.ok(!('enable_thinking' in requests[2]));
  assert.ok(!('thinking' in requests[3]) && !('enable_thinking' in requests[3]));
});

test('optional OAuth JWT survives a new application instance and rejects tampering', async () => {
  const config = { appId: 'demo', appKey: 'private-config', redirectUri: 'https://factbuddy.test/api/auth/callback', jwtSecret: 'a-test-signing-secret-with-at-least-thirty-two-bytes' };
  const provider: typeof fetch = async url => String(url).endsWith('/access_token')
    ? Response.json({ code: 20000, data: { access_token: 'private-provider-token', expires_in: 60 } })
    : Response.json({ code: 20000, data: { name: '测试用户' } });
  const build = () => createApp(noProvider(), new OptionalLlm(), createAuthRouter(config, provider));
  const login = await request(build(), '/api/auth/callback?authorization_code=demo');
  const cookie = login.header('set-cookie') ?? '';
  assert.match(cookie, /^factbuddy_sid=[\w.-]+;.*HttpOnly; Secure; SameSite=Lax/);
  assert.ok(!cookie.includes('private-provider-token'));
  const tokenCookie = cookie.split(';')[0];
  assert.deepEqual((await request(build(), '/api/auth/me', undefined, tokenCookie)).json(), { authenticated: true, user: { name: '测试用户', avatar: '' } });
  const split = tokenCookie.lastIndexOf('.') + 1;
  const altered = tokenCookie.slice(0, split) + (tokenCookie[split] === 'A' ? 'B' : 'A') + tokenCookie.slice(split + 1);
  assert.deepEqual((await request(build(), '/api/auth/me', undefined, altered)).json(), { authenticated: false });
});

test('quote matching keeps original offsets, prioritizes exact matches and rejects ambiguous anchors', () => {
  const original = '📝灵活  上班，晚间值班（需确认）！工资方案固定，细节以正式录用书为准。保险缴费起点另行确认。';
  const issue = (id: string, quote: string) => ({ id, quote, title: '条件需要核对', truth: '核对具体条件。', script: '可否书面确认？', zhihuAuthor: '', zhihuQuote: '' });
  const candidates = [
    issue('soft-overlap', '工资 方案固定,细节'),
    issue('exact', '工资方案固定，细节以正式录用书为准'),
    issue('normalized', '「灵活上班, 晚间值班(需确认)!」'),
    issue('duplicate', '灵活 上班，晚间值班（需确认）！'),
  ];
  assert.deepEqual(locateIssues(original, candidates).map(({ item, start, end }) => [item.id, original.slice(start, end)]), [
    ['normalized', '灵活  上班，晚间值班（需确认）！'],
    ['exact', '工资方案固定，细节以正式录用书为准'],
  ]);
  const fragment = '实际工时以团队…均需要当日反馈';
  const span = '实际工时以团队的最新安排决定，临时任务均需要当日反馈';
  const anchored = locateIssues(span, [issue('anchor', fragment)]);
  assert.equal(span.slice(anchored[0]?.start, anchored[0]?.end), span);
  assert.equal(locateIssues(span + '。' + span, [issue('anchor', fragment)]).length, 0);
  assert.equal(locateIssues('实际工时以团队安排为准。不同公司均需要当日反馈', [issue('anchor', fragment)]).length, 0);
});

test('fenced or prose-wrapped output tolerates trailing commas without changing quoted strings', async () => {
  const wrap = (content: string) => ({ choices: [{ message: { content } }] });
  const fenced = '示例 {"example":true}。结果：\x60\x60\x60json\n{"script":"确认 ,} 和 \\"书面\\" 承诺","items":[1,2,],}\n\x60\x60\x60\n以上为结果。';
  assert.deepEqual(completionJson(wrap(fenced), value => isRecord(value) && Array.isArray(value.items)),
    { script: '确认 ,} 和 "书面" 承诺', items: [1, 2] });
  let calls = 0;
  const model = new OptionalLlm('key', 'https://model.test/v1', 'text', async () => {
    calls++;
    return Response.json(wrap(calls === 1
      ? '输出如下 {"title":"岗位","targetRole":"求职者","verdict":"核对薪资","issues":[{"quote":"年底16 薪起;","title":"薪资需要核对","truth":"确认构成。","script":"请给明细。",},],} 以上'
      : '输出如下 {"title":"问清薪酬","summary":"逐项核对。","supplement":{"title":"薪酬明细","summary":"确认固定薪资。","script":"可否发书面明细？","relatedIssueIndex":1,},}'));
  });
  const app = createApp(noProvider(), model);
  const response = await request(app, '/api/analyze', { rawText });
  assert.equal(response.header('X-FactBuddy-Mode'), 'model');
  const document = response.json() as { issues: Array<{ quote: string }> };
  assert.deepEqual(document.issues.map(issue => issue.quote), ['年底 16 薪起；']);
  const chat = await request(app, '/api/chat', { document, question: '第 01 条怎么问？' });
  assert.equal(chat.header('X-FactBuddy-Mode'), 'model');
  assert.deepEqual((chat.json() as { supplement: unknown }).supplement, {
    title: '薪酬明细', summary: '确认固定薪资。', script: '可否发书面明细？', relatedIssueIndex: 1,
  });
});

test('invalid model replies and upstream times out without taking down the editor', async () => {
  const model = new OptionalLlm('key', 'https://model.test/v1', 'text', async (_url, options) => {
    assert.ok(options?.signal instanceof AbortSignal);
    if (String(options?.body).includes('image_url')) throw new DOMException('simulated timeout', 'TimeoutError');
    return Response.json({ choices: [{ message: { content: '{"title":"字段不完整"}' } }] });
  }, 'vision-model');
  const app = createApp(noProvider(), model);
  const result = await request(app, '/api/analyze', { rawText });
  assert.equal(result.status, 200);
  assert.equal(result.header('X-FactBuddy-Fallback-Reason'), 'invalid_model_output');
  const chat = await request(app, '/api/chat', { document: result.json(), question: '怎么问？' });
  assert.equal(chat.status, 200);
  assert.equal(chat.header('X-FactBuddy-Fallback-Reason'), 'invalid_model_output');
  assert.ok((chat.json() as { supplement: { script: string } }).supplement.script);
  const image = await request(app, '/api/analyze', { rawText, image: { mimeType: 'image/png', base64: png } });
  assert.equal(image.status, 504);
  assert.equal((image.json() as { code: string }).code, 'upstream_timeout');
});

const fallbackHeader = 'X-FactBuddy-Fallback-Reason';
const modeHeader = 'X-FactBuddy-Mode';
const online = { rawText };
const screenshot = { rawText: '', image: { mimeType: 'image/png', base64: png } };

function validCompletion(text = rawText) {
  return Response.json({ choices: [{ message: { content: JSON.stringify({ title: '测试岗位', targetRole: '求职者', verdict: '请核验薪酬',
    rawText: text, issues: [{ title: '薪酬需要明确', quote: '年底 16 薪起', truth: '请问清构成。', script: '能否书面确认薪酬构成？' }],
  }) } }] });
}
function cookieOf(result: Awaited<ReturnType<typeof request>>) {
  const value = result.cookies().map(value => value.split(';', 1)[0]).join('; ');
  assert.ok(value);
  return value;
}

test('IP cap covers session issuance, runs before malformed JSON, and obeys explicit trusted hops', async () => {
  const env = { RATE_LIMIT_IP_PER_MIN: '1' };
  const cases = [
    { config: env, expected: 429 },
    { config: { ...env, TRUST_PROXY: '1' }, expected: 400 },
  ];
  assert.equal(configuredTrustProxy(), false);
  assert.deepEqual(configuredTrustProxy('192.0.2.0/24,2001:db8::/32'), ['192.0.2.0/24', '2001:db8::/32']);
  assert.throws(() => configuredTrustProxy('true'));
  assert.throws(() => configuredTrustProxy('::ffff:10.0.0.0/8'));
  for (const { config, expected } of cases) {
    const app = createApp(noProvider(), new OptionalLlm(), createAuthRouter({}), config);
    assert.equal((await request(app, '/api/session', {}, undefined, { headers: ['X-Forwarded-For: 192.0.2.1'] })).status, 200);
    const response = await request(app, '/api/analyze', {}, undefined, { wire: '{"malformed":', headers: ['X-Forwarded-For: 192.0.2.2'] });
    assert.equal(response.status, expected);
    if (expected === 429) assert.equal(response.header(fallbackHeader), 'ip_rate_limited');
  }
});

test('precharges timed-out screenshots and keeps session points independent', async () => {
  let calls = 0;
  const llm = new OptionalLlm('test', 'https://model.test/v1', 'text', async (_url, init) => {
    calls++;
    if (String(init?.body).includes('image_url')) {
      const signal = init?.signal;
      await new Promise<void>((_resolve, reject) => {
        const safety = setTimeout(() => reject(new Error('Vision timeout missing')), 1000);
        signal?.addEventListener('abort', () => { clearTimeout(safety); reject(signal.reason); }, { once: true });
      });
    }
    return validCompletion();
  }, 'vision');
  const app = createApp(noProvider(), llm, createAuthRouter({}), {
    RATE_LIMIT_SESSION_DAILY_POINTS: '3', LLM_VISION_TIMEOUT_MS: '30', RATE_LIMIT_PUBLIC_DAILY_POINTS: '6',
  });
  const a = cookieOf(await request(app, '/api/session', {}));
  const b = cookieOf(await request(app, '/api/session', {}));
  assert.equal(((await request(app, '/api/health')).json() as { visionTimeoutMs: number }).visionTimeoutMs, 30);
  assert.notEqual(a, b);
  const image = await request(app, '/api/analyze', screenshot, a);
  assert.equal(image.status, 504);
  assert.equal(image.header(fallbackHeader), 'upstream_timeout');
  const fallback = await request(app, '/api/analyze', online, a);
  assert.equal(fallback.status, 200);
  assert.equal(fallback.header(modeHeader), 'fallback');
  assert.equal(fallback.header(fallbackHeader), 'quota_exceeded');
  const imageFallback = await request(app, '/api/analyze', screenshot, a);
  assert.equal(imageFallback.status, 429);
  assert.equal((imageFallback.json() as { code: string }).code, 'quota_exceeded');
  const chatFallback = await request(app, '/api/chat', { document: fallback.json(), question: '核实什么？' }, a);
  assert.equal(chatFallback.header(fallbackHeader), 'quota_exceeded');
  assert.equal((await request(app, '/api/analyze', online, b)).header(modeHeader), 'model');
  assert.equal((await request(app, '/api/session', {}, a).then(r => r.json()) as { remaining: number }).remaining, 0);
  assert.equal((await request(app, '/api/session', {}, b).then(r => r.json()) as { remaining: number }).remaining, 2);
  assert.equal(calls, 2);
});

test('judge link redirects cleanly, only sets valid cookies and keeps its pool after public exhaustion', async () => {
  const llm = new OptionalLlm('test', 'https://model.test/v1', 'text', async () => validCompletion(), 'vision');
  const app = createApp(noProvider(), llm, createAuthRouter({}), {
    SESSION_SECRET: 'smoke-signing-only', JUDGE_TOKEN: 'review-link-only', TRUST_PROXY: '1',
    RATE_LIMIT_PUBLIC_DAILY_POINTS: '1', RATE_LIMIT_JUDGE_DAILY_POINTS: '3', RATE_LIMIT_JUDGE_SESSION_DAILY_POINTS: '2',
  });
  assert.equal((await request(app, '/api/analyze', online)).header(modeHeader), 'model');
  assert.equal((await request(app, '/api/analyze', online)).header(fallbackHeader), 'quota_exceeded');
  const secure = { headers: ['X-Forwarded-Proto: https'] };
  const bad = await request(app, '/?judge=wrong', undefined, undefined, secure);
  assert.equal(bad.header('location'), '/');
  assert.equal(bad.header('set-cookie'), undefined);
  const landing = await request(app, '/?judge=review-link-only', undefined, undefined, secure);
  assert.equal(landing.status, 302);
  assert.equal(landing.header('location'), '/');
  const entry = await request(app, '/app?preset=jd&judge=review-link-only', undefined, undefined, secure);
  assert.equal(entry.status, 302);
  assert.equal(entry.header('location'), '/app?preset=jd');
  assert.match(entry.cookies().find(cookie => cookie.startsWith('factbuddy_judge=')) ?? '', /factbuddy_judge=.*Max-Age=14400;.*HttpOnly; Secure; SameSite=Lax/);
  assert.equal(entry.header('referrer-policy'), 'no-referrer');
  assert.equal(entry.header('cache-control'), 'no-store');
  assert.ok(entry.cookies().every(cookie => !cookie.includes('review-link-only')));
  const cookie = cookieOf(entry);
  assert.equal((await request(app, '/api/analyze', online, cookie)).header(modeHeader), 'model');
  const [value, mac] = [cookie.slice(0, cookie.lastIndexOf('.') + 1), cookie.slice(cookie.lastIndexOf('.') + 1)];
  assert.equal((await request(app, '/api/analyze', online, value + (mac[0] === 'A' ? 'B' : 'A') + mac.slice(1))).header(fallbackHeader), 'quota_exceeded');
  const reentry = await request(app, '/app?judge=review-link-only', undefined, cookie, secure);
  assert.equal((await request(app, '/api/analyze', online, cookieOf(reentry))).header(modeHeader), 'model');
  assert.equal((await request(app, '/api/analyze', online, cookie)).header(fallbackHeader), 'quota_exceeded');
  assert.equal((await request(app, '/api/analyze', online, cookieOf(landing))).header(modeHeader), 'model');
  assert.equal((await request(app, '/api/analyze', online, cookieOf(landing))).header(fallbackHeader), 'quota_exceeded');
});

test('judge concurrency remains available during public saturation, released slots are reusable', async () => {
  let begin!: () => void;
  let unblock!: () => void;
  const started = new Promise<void>(resolve => { begin = resolve; });
  const gate = new Promise<void>(resolve => { unblock = resolve; });
  const llm = new OptionalLlm('test', 'https://model.test/v1', 'text', async (_url, init) => {
    if (String(init?.body).includes('hold-public')) { begin(); await gate; }
    return validCompletion();
  });
  const app = createApp(noProvider(), llm, createAuthRouter({}), {
    RATE_LIMIT_PUBLIC_CONCURRENT: '1', RATE_LIMIT_JUDGE_CONCURRENT: '1', JUDGE_TOKEN: 'judge',
  });
  const a = cookieOf(await request(app, '/api/session', {}));
  const b = cookieOf(await request(app, '/api/session', {}));
  const j = cookieOf(await request(app, '/app?judge=judge'));
  const held = request(app, '/api/analyze', { title: 'hold-public', rawText }, a);
  await started;
  try {
    assert.equal((await request(app, '/api/analyze', online, b)).header(fallbackHeader), 'concurrency_busy');
    assert.equal((await request(app, '/api/analyze', online, j)).header(modeHeader), 'model');
  } finally { unblock(); }
  assert.equal((await held).header(modeHeader), 'model');
  assert.equal((await request(app, '/api/analyze', online, b)).header(modeHeader), 'model');
});

test('session concurrency, minute quota and expiration at midnight use separate counters', () => {
  let now = Date.parse('2026-12-06T15:59:30Z');
  const access = createAccess({
    RATE_LIMIT_SESSION_PER_MIN: '2', RATE_LIMIT_SESSION_DAILY_POINTS: '3',
  }, () => now);
  const session = { id: 'anonymous-smoke', pool: 'public' as const, expiresAt: now + 10_000_000 };
  const held = access.reserve(session, 1);
  assert.ok('release' in held);
  assert.deepEqual(access.reserve(session, 1), { reason: 'concurrency_busy' });
  held.release();
  const second = access.reserve(session, 1);
  assert.ok('release' in second);
  second.release();
  assert.equal(access.describe(session).remaining, 1);
  assert.ok('reason' in access.reserve(session, 1));
  now += 35_000;
  assert.equal(access.describe(session).remaining, 3);
  now += 25_000;
  const next = access.reserve(session, 3);
  assert.ok('release' in next);
  next.release();
  assert.equal(access.describe(session).remaining, 0);
});

test('bounded model params, compact follow-up and on-demand evidence are independent', async () => {
  let searches = 0;
  let calls = 0;
  const model = new OptionalLlm('test', 'https://model.test/v1', 'text', async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    const payload = JSON.parse(body.messages[1].content);
    assert.equal(body.enable_thinking, false);
    if (++calls === 1) {
      assert.equal(body.max_tokens, 1600);
      assert.equal(payload.rawText.length, 5000);
      return validCompletion();
    }
    assert.equal(body.max_tokens, 800);
    assert.equal(payload.activeIssue.index, 1);
    assert.ok(!('document' in payload) && !('rawText' in payload));
    assert.equal(payload.history.length, 8);
    assert.ok(payload.history.every((message: { text: string }) => message.text.length <= 350));
    return Response.json({ choices: [{ message: { content: JSON.stringify({ title: '补问', summary: '请核对固定工资。',
      supplement: { title: '薪资', summary: '先确认固定月薪', script: '可否把约定写入录用函？', relatedIssueIndex: 1 } }) } }] });
  }, 'vision', true);
  const zhihu = new ZhihuClient('test-key', async () => {
    searches++;
    return Response.json({ Code: 0, Data: { Items: [{ Title: '经验', ContentText: '把约定写进录用函。', AuthorName: '示例作者', VoteUpCount: 10 }] } });
  });
  const app = createApp(zhihu, model, createAuthRouter({}), {});
  const result = await request(app, '/api/analyze', { rawText: rawText + '补'.repeat(5000) });
  assert.equal(result.header(modeHeader), 'model');
  assert.equal((result.json() as { rawText: string }).rawText.length, rawText.length + 5000);
  assert.equal(searches, 0);
  const chat = await request(app, '/api/chat', { document: result.json(), question: '第 01 条怎么问？',
    history: Array.from({ length: 12 }, () => ({ role: 'user', text: '问'.repeat(600) })) });
  assert.equal(chat.header(modeHeader), 'model');
  assert.equal((await request(app, '/api/evidence?topic=unknown')).status, 400);
  const evidence = await request(app, '/api/evidence?topic=salary');
  assert.deepEqual(evidence.json(), { author: '示例作者', quote: '把约定写进录用函。' });
  await request(app, '/api/evidence?topic=salary');
  assert.equal(searches, 1);
});
