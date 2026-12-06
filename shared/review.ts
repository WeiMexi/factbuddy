import { maxTextLength, type AnalysisDocument, type AnalyzeRequest, type ChatReply, type ChatRequest, type IssueItem } from '../src/types/factbuddy';

export const factId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
export const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
export const bounded = (input: unknown, max: number) => typeof input === 'string' ? input.trim().slice(0, max) : '';

const punctuation: Record<string, string> = { '，': ',', '。': '.', '：': ':', '；': ';', '！': '!', '？': '?', '（': '(', '）': ')' };
const outerQuote = /^["'“”‘’「」『』＂＇]+|["'“”‘’「」『』＂＇]+$/g;

function normalizeQuote(text: string, offsets?: number[]) {
  let normalized = '';
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (/\s/u.test(char)) continue;
    normalized += punctuation[char] ?? char;
    offsets?.push(index);
  }
  return normalized;
}

function* occurrences(text: string, fragment: string) {
  if (!fragment) return;
  for (let start = text.indexOf(fragment); start >= 0; start = text.indexOf(fragment, start + 1)) {
    yield { start, end: start + fragment.length };
  }
}

function* anchorMatches(text: string, quote: string) {
  const sides = quote.split(/…+|\.{3,}/u);
  if (sides.length > 2) return;
  const width = Math.min(8, Math.floor(quote.length / 2), ...sides.map(side => side.length));
  if (width < 6) return;
  const tail = quote.slice(-width);
  const expected = sides.reduce((count, side) => count + side.length, 0);
  const allowance = sides.length === 2 ? 48 : Math.min(24, Math.ceil(expected / 3));
  const minimum = Math.max(width * 2, expected - (sides.length === 2 ? 0 : allowance));
  for (const { start } of occurrences(text, quote.slice(0, width))) {
    for (let right = text.indexOf(tail, start + minimum - width);
      right >= 0 && right + width - start <= expected + allowance;
      right = text.indexOf(tail, right + 1)) {
      const middle = text.slice(start + width, right);
      if (!/[。！？!?]|\.(?!\d)/u.test(middle)) yield { start, end: right + width };
    }
  }
}

export function locateIssues(rawText: string, issues: IssueItem[]) {
  const ranges: Array<{ item: IssueItem; start: number; end: number; index: number }> = [];
  const ids = new Set<string>();
  const seenQuotes = new Set<string>();
  const available = ({ start, end }: { start: number; end: number }) => ranges.every(range => end <= range.start || start >= range.end);
  const offsets: number[] = [];
  let normalized: string | undefined;
  const candidates = issues.map((item, index) => ({ item, index, quote: normalizeQuote(item.quote).replace(outerQuote, '') }));
  for (const stage of ['exact', 'normalized', 'anchor'] as const) {
    for (const { item, index, quote } of candidates) {
      if (!quote || ids.has(item.id) || seenQuotes.has(quote)) continue;
      let match: { start: number; end: number } | undefined;
      if (stage === 'exact') {
        for (const range of occurrences(rawText, item.quote)) {
          if (!available(range)) continue;
          match = range;
          break;
        }
      } else {
        normalized ??= normalizeQuote(rawText, offsets);
        const matches = stage === 'normalized' ? occurrences(normalized, quote) : anchorMatches(normalized, quote);
        for (const range of matches) {
          const start = offsets[range.start];
          const end = offsets[range.end - 1] + 1;
          if (!available({ start, end }) || (stage === 'anchor' && /\r?\n\s*\r?\n/u.test(rawText.slice(start, end)))) continue;
          if (stage === 'anchor' && match) { match = undefined; break; }
          match = { start, end };
          if (stage === 'normalized') break;
        }
      }
      if (!match) continue;
      ranges.push({ item, index, ...match });
      ids.add(item.id);
      seenQuotes.add(quote);
    }
  }
  return ranges.sort((a, b) => a.start - b.start);
}

interface Rule { match: RegExp; role: string; title: string; truth: string; script: string }
const rules: Rule[] = [
  { match: /试用期|公积金|社保|转正/, role: '求职者', title: '试用待遇模糊', truth: '试用期工资、转正标准和缴费开始日期是三件事。先逐项确认，避免把“转正后再说”当成确定承诺。', script: '请把试用期工资、考核通过标准，以及社保和公积金分别从哪个月开始缴写清楚，可以写入录用函吗？' },
  { match: /弹性|不打卡|加班|大小周|奋斗|下班|随时在线/, role: '求职者', title: '工时边界模糊', truth: '“弹性”只描述了制度名称。实际离岗时间、晚间响应和调休方式才决定额外工时。', script: '请问团队最近一周通常几点下班，周末或晚间需要响应的频率是多少？加班如何记时和调休？' },
  { match: /薪资|绩效|期权|\d+\s*薪|底薪|上不封顶|奖金/, role: '求职者', title: '薪酬兑现含糊', truth: '综合薪资可能把绩效、年终和权益算在一起。用合同固定金额估算做决定时能依靠的收入。', script: '能否分别告诉我合同固定月薪、绩效占比、奖金发放条件和权益兑现规则？哪些金额会写入录用函？' },
  { match: /隔断|步行\s*\d+\s*分钟|地铁|独立卫浴|面积/, role: '租客', title: '房源描述待核', truth: '便捷、独立之类的词由对方定义。现场核对房间用途、路线、钥匙和共用空间的边界。', script: '请发房间实拍、平面图和从小区门口到地铁口的定位，我想预约白天实地确认。' },
  { match: /水电|民水民电|服务费|网费|抄表|电费/, role: '租客', title: '收费口径不清', truth: '费用名称相同也可能按不同单价或摊分方式结算。先拿到原始账单、表号与分摊公式。', script: '可以发最近一期账单吗？水电单价、公摊算法和其他每月费用，麻烦逐项写进合同。' },
  { match: /押金|退租|折旧|损耗|转租|维修|清洁费|违约金/, role: '租客', title: '退租扣费隐患', truth: '退租时最容易争议的是扣费条件、验收标准和退还日程。先对照合同文字，把口头承诺写下来。', script: '请把押金退还日期、可扣除情形和验收标准列在合同里。若有扣款，是否会提供明细及凭证？' },
  { match: /拆封|不退|无理由|保修|质保|返现|运费/, role: '消费者', title: '售后条件含糊', truth: '能否验货、如何退换与卖家承诺的质保范围要分开看。核对平台订单页规则，并留存客服确认。', script: '在仅拆封验货且配件齐全的情况下，能否退换？请发订单页的退换与质保规则链接，说明运费由谁承担。' },
  { match: /平替|零延迟|自研|芯片|旗舰|降噪|参数/, role: '消费者', title: '宣传指标空泛', truth: '“旗舰级”和“零延迟”没有给出可复现的对比条件。核对量产型号、测试环境和可查证的具体参数。', script: '请发这一订单对应的商品型号、核心参数和测试条件，我想按实际用途核对。' },
  { match: /原价|限时|破价|清仓|手慢无|最后\s*\d+|定金/, role: '消费者', title: '紧迫感催单', truth: '倒计时与原价对比会让人忽略成交价和退出条件。下单前确认含运费总价及取消规则。', script: '请确认实付总价、包含的服务，以及我在发货或履约前取消时的退款条件。' },
  { match: /口头|以实际|以最终|视情况|另行|保证|承诺|酌情|最终解释权/, role: '审阅者', title: '承诺缺乏细则', truth: '这句话把最终口径留给了对方。先明确适用范围、可量化标准以及发生变化时的处理。', script: '请确认这条承诺的适用范围、具体标准、完成时间，以及未兑现时如何处理，方便我们书面留存。' },
];

export function offlineAnalyze(request: AnalyzeRequest): AnalysisDocument {
  const rawText = request.rawText.slice(0, maxTextLength);
  const issues: IssueItem[] = [];
  const roles = new Map<string, number>();
  const used = new Set<string>();
  for (const chunk of rawText.matchAll(/[^。！？!?；;，,\n]+/g)) {
    const quote = chunk[0].trim();
    const rule = rules.find(entry => entry.match.test(quote) && !used.has(entry.title));
    if (quote.length < 3 || !rule) continue;
    used.add(rule.title);
    roles.set(rule.role, (roles.get(rule.role) ?? 0) + 1);
    issues.push({ id: `issue-${issues.length + 1}`, quote, title: rule.title, truth: rule.truth, script: rule.script, zhihuAuthor: '', zhihuQuote: '' });
    if (issues.length === 8) break;
  }
  if (!issues.length && rawText.trim().length >= 6) {
    const quote = rawText.split(/\r?\n/).find(line => line.trim().length >= 6)?.trim().slice(0, 110) ?? rawText.trim().slice(0, 110);
    issues.push({ id: 'issue-1', quote, title: '关键细节待核', truth: '单靠这段文字还不能判断是否有实质风险。确认时间、费用和责任归属，便于后续按同一版本沟通。', script: '关于这段约定，方便把时间、费用和双方各自负责的事项列清楚，发我一份文字确认吗？', zhihuAuthor: '', zhihuQuote: '' });
  }
  const role = [...roles].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '审阅者';
  const title = bounded(request.title, 100) || rawText.trim().split(/[\r\n。；]/)[0].slice(0, 22) || '截图审阅稿';
  return {
    id: `custom-${factId()}`, source: 'custom', title, targetRole: role, rawText, issues, supplements: [], createdAt: Date.now(),
    verdict: !rawText.trim() && request.image
      ? '当前离线，无法从截图读取原话。点「编辑原文」贴入截图文字后，即可逐句排雷。'
      : issues.length ? `已标出 ${issues.length} 处需核验的原话。先用左侧话术问清书面条件，再决定是否继续。`
        : '这段文字暂未找到足够明确的核验线索，可以贴一段包含具体条件的原文。',
  };
}

export function normalizeReply(value: unknown, issueCount: number): ChatReply | undefined {
  if (!isRecord(value)) return;
  const title = bounded(value.title, 42);
  const summary = bounded(value.summary, 1100);
  if (!title || !summary) return;
  const nested = isRecord(value.supplement) ? value.supplement : undefined;
  const index = nested?.relatedIssueIndex === null ? null : nested?.relatedIssueIndex ?? value.relatedIssueIndex;
  const relatedIssueIndex = typeof index === 'number' && Number.isInteger(index) && index > 0 && index <= issueCount ? index : undefined;
  const script = bounded(nested?.script, 1000) || bounded(value.script, 1000) || undefined;
  return { title, summary, script, relatedIssueIndex, supplement: script ? {
    title: bounded(nested?.title, 42) || title, summary: bounded(nested?.summary, 1100) || summary, script,
    relatedIssueIndex: relatedIssueIndex ?? null,
  } : undefined };
}

export function offlineChat(input: ChatRequest): ChatReply {
  const reply = offlineReply(input);
  return normalizeReply(reply, input.document.issues.length) ?? reply;
}

function offlineReply({ document, question, history, activeIssueIndex }: ChatRequest): ChatReply {
  const keywords = question.match(/社保|公积金|试用期|年终|期权|底薪|绩效|押金|退租|折旧|水电|维修|芯片|贴牌|拆封|退货|保修|限时|原价|返现/g) ?? [];
  const requested = question.match(/第\s*0?(\d+)\s*条/)?.[1];
  const matching = document.issues.findIndex(item => keywords.some(word => `${item.title}${item.quote}${item.script}`.includes(word)));
  const previous = [...history].reverse().find(item => item.role === 'assistant');
  const preferred = requested ? Number(requested) : matching >= 0 ? matching + 1 : activeIssueIndex ?? previous?.relatedIssueIndex ?? 1;
  const index = Math.min(Math.max(preferred, 1), document.issues.length);
  const item = document.issues[index - 1];
  if (!item) return { title: '先补齐原话', summary: '把对方原话或书面条款贴入审阅稿，再对照核验责任、费用和时间。', script: '请把这一项的具体书面规则发我一份，标出费用、时间和各自责任，谢谢。' };
  if (/回避|不回复|含糊|打太极|怎么回|怎么说/.test(question)) return {
    title: '把模糊答复问实', relatedIssueIndex: index,
    summary: `把问题限定在「${item.title}」的书面口径。对方若只承诺“到时再说”，可以先记录未确认条件，暂缓作决定。`,
    script: `谢谢。关于这条约定，我需要先确认具体标准和适用条件。能否先给一份书面答复？收到后我再确认下一步。`,
  };
  return {
    title: '补问' + item.title, relatedIssueIndex: index,
    summary: item.truth + ' 拿到答复后，核对它有没有写入实际生效的书面版本。',
    script: `关于「${item.quote.slice(0, 70)}」这项，方便把对应的正式条款或执行示例发我一份吗？如果口头说明与书面条款有差异，最终以哪一版为准？`,
  };
}
