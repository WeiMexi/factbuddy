import { defaultVisionTimeoutMs, maxImageBytes, maxTextLength, type AnalysisDocument, type AnalyzeRequest, type ChatMessage, type ChatRequest, type IssueItem } from '../../src/types/factbuddy';
import { bounded, isRecord, locateIssues, normalizeReply, offlineAnalyze, offlineChat } from '../../shared/review';
import { InvalidModelOutput, OptionalLlm } from './llm';
import { positiveInteger } from './access';

export function readAnalyze(value: unknown): AnalyzeRequest | undefined {
  if (!isRecord(value)) return;
  const rawText = typeof value.rawText === 'string' ? value.rawText : '';
  if (rawText.length > maxTextLength || (!rawText.trim() && value.image === undefined)) return;
  const title = bounded(value.title, 100);
  if (value.image === undefined) return { rawText, title };
  if (!isRecord(value.image)) return;
  const { mimeType, base64 } = value.image;
  if ((mimeType !== 'image/png' && mimeType !== 'image/jpeg') || typeof base64 !== 'string'
    || !base64.length || base64.length > Math.ceil(maxImageBytes / 3) * 4 || base64.length % 4 !== 0
    || !/^[a-z0-9+/]+={0,2}$/i.test(base64)) return;
  const file = Buffer.from(base64, 'base64');
  const magic = mimeType === 'image/png' ? '89504e470d0a1a0a' : 'ffd8ff';
  if (file.length > maxImageBytes || file.subarray(0, magic.length / 2).toString('hex') !== magic) return;
  return { rawText, title, image: { mimeType, base64 } };
}

function normalizeIssues(value: unknown, rawText: string, limit = 10): IssueItem[] {
  if (!Array.isArray(value)) return [];
  const candidates = value.slice(0, 10).flatMap((item: unknown, index) => {
    if (!isRecord(item) || typeof item.quote !== 'string' || item.quote.length > 600) return [];
    const { quote } = item;
    const title = bounded(item.title, 10);
    const truth = bounded(item.truth, 420);
    const script = bounded(item.script, 500);
    const author = bounded(item.zhihuAuthor, 75);
    const evidence = bounded(item.zhihuQuote, 270);
    // Accept only an explicitly attributed excerpt already present in supplied material.
    const attributed = author && evidence && rawText.split(/\r?\n/u).some(line => line.includes('知乎') && line.includes(author) && line.includes(evidence));
    return quote.trim() && [...title].length >= 4 && truth && script ? [{
      id: `issue-${index + 1}`, quote, title, truth, script, zhihuAuthor: attributed ? author : '', zhihuQuote: attributed ? evidence : '',
    }] : [];
  });
  return locateIssues(rawText, candidates).filter(({ start, end }) => end - start <= 600).slice(0, limit)
    .map(({ item, start, end }) => ({ ...item, quote: rawText.slice(start, end) }));
}

export function readChat(value: unknown): ChatRequest | undefined {
  if (!isRecord(value) || !isRecord(value.document) || typeof value.question !== 'string'
    || value.question.length > 1000 || !value.question.trim() || typeof value.document.rawText !== 'string'
    || value.document.rawText.length > maxTextLength || !Array.isArray(value.document.issues)) return;
  const input = value.document;
  const rawText = input.rawText as string;
  const issues = normalizeIssues(input.issues, rawText);
  const document: AnalysisDocument = {
    ...offlineAnalyze({ rawText, title: bounded(input.title, 100) }),
    targetRole: bounded(input.targetRole, 35) || '审阅者',
    verdict: bounded(input.verdict, 330), issues,
  };
  const history: ChatMessage[] = [];
  for (const item of Array.isArray(value.history) ? value.history.slice(-8) : []) {
    if (!isRecord(item)) continue;
    if (item.role === 'user' && bounded(item.text, 1000)) history.push({ id: String(history.length), role: 'user', text: bounded(item.text, 1000) });
    if (item.role === 'assistant') {
      const reply = normalizeReply(item, issues.length);
      if (reply) history.push({ id: String(history.length), role: 'assistant', ...reply });
    }
  }
  const index = value.activeIssueIndex;
  return { document, question: value.question.trim(), history,
    activeIssueIndex: typeof index === 'number' && Number.isInteger(index) && index > 0 && index <= issues.length ? index : undefined };
}

export type FallbackCode = 'no_key' | 'upstream_timeout' | 'invalid_model_output' | 'upstream_unavailable';
type Outcome<T> = { data: T; fallback?: FallbackCode };

export class ImageReviewError extends Error {
  constructor(readonly code: Exclude<FallbackCode, 'no_key'> | 'vision_not_configured') {
    super(code);
  }
}

function failureCode(error: unknown) {
  if (error instanceof InvalidModelOutput || error instanceof SyntaxError) return 'invalid_model_output';
  return error instanceof Error && error.name === 'TimeoutError' ? 'upstream_timeout' : 'upstream_unavailable';
}

function validAnalysis(value: unknown) {
  return isRecord(value) && Boolean(bounded(value.title, 100) && bounded(value.targetRole, 35) && bounded(value.verdict, 330))
    && Array.isArray(value.issues);
}

export class Reviewer {
  constructor(private readonly llm: OptionalLlm, env: NodeJS.ProcessEnv = process.env) {
    this.inputLimit = positiveInteger(env.LLM_MAX_INPUT_CHARS, 5000, maxTextLength);
    this.visionTimeout = positiveInteger(env.LLM_VISION_TIMEOUT_MS, defaultVisionTimeoutMs, 120_000);
  }

  private readonly inputLimit: number;
  readonly visionTimeout: number;

  async analyze(input: AnalyzeRequest, signal?: AbortSignal): Promise<Outcome<AnalysisDocument>> {
    if (input.image && !this.llm.visionConfigured) throw new ImageReviewError('vision_not_configured');
    let document = offlineAnalyze(input);
    let fallback: FallbackCode | undefined = 'no_key';
    const excerpt = input.rawText.slice(0, this.inputLimit);
    if (this.llm.configured) {
      try {
        const result = await this.llm.json(
          '你是知乎清醒搭子的纸面审阅员。只返回一个 JSON 对象，必填 title、targetRole、verdict、issues。对截图逐字转录可见文字到 rawText；若用户已粘贴原文，以该原文为引文来源。无可读截图文字时返回空 rawText，禁止编造。按价值选 3–5 条风险，证据不足就少给。每条 issue 包含 quote、4–10 字 title、1–2 句 truth 和可直接发送的 script。每个 quote 必须逐字复制原文的连续子串，保留全部空白、换行和全角或半角标点，禁止用省略号缩写、合并不连续片段或改写标点。优先选短而完整、互不重叠的片段。只有原文本身明确标注了知乎作者与引语才逐字填 zhihuAuthor 和 zhihuQuote，否则填空字符串。',
          { title: input.title, rawText: excerpt }, {
            timeout: input.image ? this.visionTimeout : 30_000, maxTokens: 1600, image: input.image, signal,
            accepts: value => validAnalysis(value) && (!input.image || Boolean(excerpt.trim())
              || isRecord(value) && Boolean(bounded(value.rawText, maxTextLength))),
          },
        );
        if (!isRecord(result) || !Array.isArray(result.issues)) throw new InvalidModelOutput();
        const rawText = input.rawText.trim() ? input.rawText : typeof result.rawText === 'string' ? result.rawText.slice(0, maxTextLength) : '';
        const issues = normalizeIssues(result.issues, excerpt.trim() ? excerpt : rawText, 5);
        const transcript = offlineAnalyze({ ...input, rawText });
        if (!issues.length && (transcript.issues.length || result.issues.length)) {
          document = transcript;
          fallback = 'invalid_model_output';
        } else {
          document = { ...transcript, title: input.title || bounded(result.title, 100),
            targetRole: bounded(result.targetRole, 35), issues, verdict: bounded(result.verdict, 330),
            notice: input.rawText.length > excerpt.length ? '在线模型已审阅原文前 ' + this.inputLimit + ' 字。' : undefined };
          fallback = undefined;
        }
      } catch (error) {
        fallback = failureCode(error);
        if (input.image) throw new ImageReviewError(fallback);
      }
    }
    return { data: document, fallback };
  }

  async chat(input: ChatRequest, signal?: AbortSignal) {
    let fallback: FallbackCode = 'no_key';
    if (this.llm.configured) {
      try {
        const { document, question, history, activeIssueIndex } = input;
        const issueCount = document.issues.length;
        const explicit = Number(question.match(/第\s*(\d+)\s*条/)?.[1]);
        const index = (explicit > 0 && explicit <= issueCount ? explicit : activeIssueIndex) ?? (issueCount ? 1 : undefined);
        const issue = index ? document.issues[index - 1] : undefined;
        const context = {
          question, title: document.title, targetRole: document.targetRole,
          summary: document.verdict || document.rawText.slice(0, 350),
          activeIssue: issue ? { index, quote: issue.quote, title: issue.title, truth: issue.truth } : undefined,
          history: history.slice(-8).map(message => message.role === 'user'
            ? { role: 'user', text: message.text.slice(0, 350) }
            : { role: 'assistant', text: message.summary.slice(0, 350) }),
        };
        const answer = await this.llm.json(
          '你是清醒搭子。结合文稿、风险条目和追问记录，直接回答。只返回一个 JSON 对象，必填 title、summary、supplement。supplement 必须是对象，包含 title、summary、可直接发送给对方且无旁白的 script、对应 activeIssue.index 的整数 relatedIssueIndex；无对应条目填 null。给出一个可核实的下一步和可归档话术，即使信息不足也要给出补齐信息的话术。引用依据原稿，不虚构证据。',
          context, { timeout: 30_000, maxTokens: 800, signal, accepts: value => Boolean(normalizeReply(value, issueCount)?.supplement) },
        );
        const data = normalizeReply(answer, issueCount);
        if (data?.supplement) return { data };
        fallback = 'invalid_model_output';
      } catch (error) { fallback = failureCode(error); }
    }
    return { data: offlineChat(input), fallback };
  }
}
