import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { loadEnvFile } from 'node:process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const envFile = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envFile)) loadEnvFile(envFile);

const rawText = '星屿工作室招聘产品运营专员。实行弹性工作制，不打卡。活动期需晚间响应，具体频率由团队安排。综合月薪 10,000–16,000 元，含绩效与团队奖金。年底承诺 16 薪，具体以业绩为准。试用期三个月，工资按约定薪资八折发放。公积金缴纳时间转正时再确认。';
const title = '示例招聘 JD · 产品运营';
const isText = value => typeof value === 'string' && Boolean(value.trim());
const hasText = (value, fields) => value && fields.every(field => isText(value[field]));
const maxImageBytes = 5 * 1024 * 1024;

async function loadImage(path) {
  if ((await stat(path)).size > maxImageBytes) throw new Error('图片超过 5 MB，请先压缩');
  const data = await readFile(path);
  if (data.length > maxImageBytes) throw new Error('图片超过 5 MB，请先压缩');
  const mimeType = data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? 'image/png'
    : data.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'image/jpeg' : '';
  if (!mimeType) throw new Error('图片必须为 PNG 或 JPG');
  return { mimeType, base64: data.toString('base64') };
}

function checkAnalysis(value, result, expectedText, requireIssue) {
  if (!hasText(value, ['id', 'title', 'targetRole', 'verdict', 'rawText']) || value.source !== 'custom'
      || !Number.isFinite(value.createdAt) || !Array.isArray(value.supplements) || !Array.isArray(value.issues)
      || value.issues.some(issue => !hasText(issue, ['id', 'quote', 'title', 'truth', 'script'])
        || typeof issue.zhihuAuthor !== 'string' || typeof issue.zhihuQuote !== 'string')) {
    throw new Error('分析响应字段不完整');
  }
  const original = expectedText ?? value.rawText;
  if (value.rawText !== original) throw new Error('分析结果改动了输入原文');
  const count = value.issues.filter(issue => original.includes(issue.quote)).length;
  result.matches = count + '/' + value.issues.length + (value.issues.length
    ? '（' + (count / value.issues.length * 100).toFixed(0) + '%）' : '（无引文）');
  if (requireIssue && !value.issues.length) throw new Error('招聘测试文案没有返回可核验引文');
  if (count !== value.issues.length) throw new Error('引文精确命中率低于 100%');
  return value;
}

function browserSession(base) {
  const jar = new Map();
  const cookies = () => [...jar.values()].join('; ');
  async function send(path, options = {}) {
    const { body, timeout = 35_000, method = 'POST' } = options;
    const headers = {};
    if (jar.size) headers.Cookie = cookies();
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await fetch(new URL(path, base), { method, headers,
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeout), redirect: 'manual' });
    } catch { throw new Error('服务无法连接或请求超时'); }
    const setCookies = response.headers.getSetCookie();
    for (const value of setCookies) {
      const pair = value.split(';', 1)[0];
      const name = pair.slice(0, pair.indexOf('='));
      if (name === 'factbuddy_review' || name === 'factbuddy_judge') jar.set(name, pair);
    }
    return { response, setCookies };
  }
  async function describe() {
    const { response } = await send('/api/session');
    const value = await response.json().catch(() => undefined);
    if (!response.ok || !['public', 'judge'].includes(value?.pool) || !Number.isInteger(value.limit)
        || !Number.isInteger(value.remaining) || !Number.isInteger(value.visionTimeoutMs)) {
      throw new Error('无法读取会话额度（HTTP ' + response.status + '）');
    }
    return value;
  }
  return { send, describe, get cookie() { return cookies(); } };
}

async function run() {
  let options;
  let base;
  try {
    options = parseArgs({ options: { url: { type: 'string' }, image: { type: 'string' }, 'judge-token': { type: 'string' } } }).values;
    base = new URL(options.url || process.env.FACTBUDDY_BASE_URL || 'http://localhost:' + (process.env.PORT || 3000));
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
    if (base.username || base.password || base.search || base.hash || base.pathname !== '/'
        || !(base.protocol === 'https:' || (base.protocol === 'http:' && local))) throw new Error();
  } catch {
    console.error('用法：npm run test:live -- [--url <HTTPS 站点或本机地址>] [--image <PNG/JPG>] [--judge-token <评委口令>]');
    process.exitCode = 1;
    return;
  }
  const token = options['judge-token'] ?? process.env.FACTBUDDY_SMOKE_JUDGE_TOKEN;
  const rows = [];
  const publicA = browserSession(base);
  const publicB = browserSession(base);

  async function check(label, action) {
    const start = performance.now();
    const row = { label, matches: '—', mode: '—', status: '通过', note: '' };
    rows.push(row);
    try { return await action(row); }
    catch (error) {
      row.status = '失败';
      row.note = error instanceof Error && !(error instanceof TypeError) && !('code' in error) ? ' · ' + error.message : ' · 无法读取输入或服务响应';
      process.exitCode = 1;
    } finally { row.seconds = ((performance.now() - start) / 1000).toFixed(2); }
  }

  async function model(session, path, body, row, timeout) {
    const { response } = await session.send(path, { body, timeout });
    const mode = response.headers.get('X-FactBuddy-Mode');
    const reason = response.headers.get('X-FactBuddy-Fallback-Reason');
    row.mode = mode === 'model' ? 'model' : mode === 'fallback' ? 'fallback' + (reason ? '（' + reason + '）' : '') : '缺少模式响应头';
    if (!response.ok) throw new Error('HTTP ' + response.status);
    if (mode !== 'model') throw new Error('服务没有返回真实模型结果。请检查服务端 Key、额度和上游状态');
    return await response.json();
  }

  const initial = await check('签发两个公开会话', async () => {
    const a = await publicA.describe();
    const b = await publicB.describe();
    if (a.pool !== 'public' || b.pool !== 'public' || !publicA.cookie || !publicB.cookie || publicA.cookie === publicB.cookie
        || a.remaining !== a.limit || b.remaining !== b.limit) throw new Error('两个浏览器未分别获得可用的公开额度');
    return { a, b };
  });
  const payload = { rawText, title };
  const analyzeText = async (session, row) => checkAnalysis(await model(session, '/api/analyze', payload, row), row, rawText, true);

  if (initial) {
    const document = await check('中文招聘 JD 文本排雷', row => analyzeText(publicA, row));
    if (document) {
      await check('同出口会话独立扣点', async row => {
        const a = await publicA.describe();
        const b = await publicB.describe();
        if (a.remaining !== initial.a.remaining - 1 || b.remaining !== initial.b.remaining) throw new Error('会话 A 扣点影响了会话 B，或扣点值不符');
        await analyzeText(publicB, row);
        const afterB = await publicB.describe();
        const afterA = await publicA.describe();
        if (afterB.remaining !== b.remaining - 1 || afterA.remaining !== a.remaining) throw new Error('会话 B 扣点结果不符');
      });
      await check('上下文追问与归档', async row => {
        const value = await model(publicA, '/api/chat', {
          document, question: '第 01 条怎么问？请给一条能直接发给对方的核实话术，关联第 01 条。', history: [], activeIssueIndex: 1,
        }, row);
        if (!hasText(value, ['title', 'summary']) || !hasText(value.supplement, ['title', 'summary', 'script'])
            || value.supplement.relatedIssueIndex !== 1) throw new Error('追问缺少正文、归档字段或正确的关联条目');
        row.note = ' · 无独立引文，归档关联第 01 条通过';
      });
    } else {
      rows.push({ label: '同出口会话独立扣点与追问', status: '跳过', seconds: '0.00', matches: '—', mode: '—', note: ' · 需要先取得真实文本分析结果' });
    }
    if (options.image) {
      await check('截图多模态分析', async row => {
        const session = await publicA.describe();
        const image = await loadImage(options.image);
        const result = await model(publicA, '/api/analyze', { rawText: '', image }, row, session.visionTimeoutMs + 5000);
        checkAnalysis(result, row, undefined, true);
        row.note = ' · 命中率按模型转录文本计算';
      });
    }
  }

  if (token) {
    await check('评委链接清理与真实模型', async row => {
      const reviewer = browserSession(base);
      const query = new URLSearchParams({ judge: token, preset: 'jd' });
      const { response, setCookies } = await reviewer.send('/app?' + query, { method: 'GET', timeout: 10_000 });
      const setCookie = setCookies.find(value => value.startsWith('factbuddy_judge='));
      const clean = response.headers.get('Location');
      const secure = base.protocol !== 'https:' || /;\s*Secure(?:;|$)/i.test(setCookie ?? '');
      if (response.status !== 302 || clean !== '/app?preset=jd' || !setCookie || !secure
          || !/;\s*HttpOnly(?:;|$)/i.test(setCookie) || !/;\s*SameSite=Lax(?:;|$)/i.test(setCookie)) {
        throw new Error('评委链接没有返回预期的 302、干净地址或评委 Cookie（检查口令和反代 HTTPS 配置）');
      }
      const current = await reviewer.describe();
      if (current.pool !== 'judge') throw new Error('评委 Cookie 未进入评委池');
      await analyzeText(reviewer, row);
      if ((await reviewer.describe()).remaining !== current.remaining - 1) throw new Error('评委点数未按预期扣除');
    });
  }

  console.log('FactBuddy 真实上游验收');
  for (const row of rows) {
    console.log(row.label + '｜' + row.status + '｜耗时 ' + row.seconds + ' 秒｜精确引文 ' + row.matches + '｜' + row.mode + row.note);
  }
}

await run();
