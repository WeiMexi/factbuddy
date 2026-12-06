import { isRecord, locateIssues, normalizeReply, offlineAnalyze, offlineChat } from '../../shared/review';
import { defaultVisionTimeoutMs, type AnalysisDocument, type AnalyzeRequest, type ChatRequest, type IssueItem, type SupplementItem } from '../../src/types/factbuddy';

function textFields(value: Record<string, unknown>, keys: string[]) {
  return keys.every(key => typeof value[key] === 'string');
}

export function validIssue(value: unknown): value is IssueItem {
  return isRecord(value) && textFields(value, ['id', 'quote', 'title', 'truth', 'script', 'zhihuAuthor', 'zhihuQuote']);
}

export function validSupplement(value: unknown): value is SupplementItem {
  return isRecord(value) && textFields(value, ['id', 'messageId', 'title', 'summary'])
    && (value.script === undefined || typeof value.script === 'string')
    && (value.relatedIssueIndex === undefined || Number.isInteger(value.relatedIssueIndex));
}

export function validDocument(value: unknown): value is AnalysisDocument {
  return isRecord(value) && value.source === 'custom' && textFields(value, ['id', 'title', 'targetRole', 'verdict', 'rawText'])
    && (value.notice === undefined || typeof value.notice === 'string')
    && typeof value.createdAt === 'number' && Number.isFinite(value.createdAt)
    && Array.isArray(value.issues) && value.issues.every(validIssue)
    && Array.isArray(value.supplements) && value.supplements.every(validSupplement);
}

export async function fetchEvidence(topic: string, signal: AbortSignal) {
  const response = await fetch('/api/evidence?' + new URLSearchParams({ topic }), { signal });
  if (!response.ok) return;
  const value: unknown = await response.json();
  if (isRecord(value) && typeof value.author === 'string' && typeof value.quote === 'string') {
    return { author: value.author, quote: value.quote };
  }
}

let visionPolicy: Promise<number> | undefined;

export function loadVisionTimeout() {
  return visionPolicy ??= fetch('/api/health', { signal: AbortSignal.timeout(1200) }).then(async response => {
    const value: unknown = await response.json();
    if (!response.ok || !isRecord(value) || typeof value.visionTimeoutMs !== 'number'
      || !Number.isSafeInteger(value.visionTimeoutMs) || value.visionTimeoutMs <= 0 || value.visionTimeoutMs > 120_000) {
      throw new Error('Vision configuration unavailable');
    }
    return value.visionTimeoutMs;
  }).catch(() => {
    visionPolicy = undefined;
    return defaultVisionTimeoutMs;
  });
}

const fallbackDetails: Record<string, string> = {
  quota_exceeded: '今日在线试用额度已用完',
  concurrency_busy: '当前在线审阅繁忙',
  session_rate_limited: '本会话请求过于频繁',
  ip_rate_limited: '当前网络访问过于频繁',
  no_key: '在线模型未配置',
  upstream_timeout: '在线模型响应超时',
  invalid_model_output: '在线模型返回的结果未能通过校验',
  upstream_unavailable: '在线模型暂不可用',
};

const imageDetails: Record<string, string> = {
  vision_not_configured: '当前未配置截图识别模型。可以粘贴截图里的文字继续检测。',
  upstream_timeout: '截图识别超时。可以重试，或粘贴截图里的文字继续检测。',
  invalid_model_output: '这张截图暂未识别出可用文字。可以换一张清晰截图，或粘贴文字继续检测。',
  upstream_unavailable: '截图识别服务暂不可用。可以重试，或粘贴文字继续检测。',
  IMAGE_TOO_LARGE: '截图超出服务大小限制。可以换一张截图，或粘贴文字继续检测。',
  IMAGE_INVALID: '服务未能读取这张截图。可以换一张 PNG/JPG 截图，或粘贴文字继续检测。',
};

export class ImageAnalysisError extends Error {
  constructor(code: string) {
    super(imageDetails[code] ?? (fallbackDetails[code] ? fallbackDetails[code] + '。可以粘贴截图里的文字继续检测。' : imageDetails.upstream_unavailable));
  }
}

async function post(path: string, input: unknown, signal: AbortSignal, timeout: number, image = false) {
  const response = await fetch(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
  });
  const content: unknown = await response.json().catch(() => undefined);
  const codeHeader = response.headers.get('X-FactBuddy-Fallback-Reason') ?? '';
  if (!response.ok) {
    if (image) {
      const code = isRecord(content) && typeof content.code === 'string' ? content.code
        : response.status === 413 ? 'IMAGE_TOO_LARGE' : response.status === 400 ? 'IMAGE_INVALID' : 'upstream_unavailable';
      throw new ImageAnalysisError(code);
    }
    throw new ReviewRequestError(fallbackDetails[codeHeader] ?? fallbackDetails.upstream_unavailable);
  }
  const reason = response.headers.get('X-FactBuddy-Mode') === 'fallback'
    ? fallbackDetails[codeHeader] ?? fallbackDetails.upstream_unavailable : undefined;
  return { content, reason };
}

function offlineNotice(reason: string, task: string) {
  return reason + '，已用离线规则' + task + '。';
}

class ReviewRequestError extends Error {}

function failureReason(error: unknown) {
  if (error instanceof ReviewRequestError) return error.message;
  return error instanceof Error && error.name === 'TimeoutError' ? fallbackDetails.upstream_timeout : '暂时无法连接在线服务';
}

export async function analyzeDocument(input: AnalyzeRequest, signal: AbortSignal): Promise<AnalysisDocument> {
  let reason = fallbackDetails.invalid_model_output;
  try {
    const timeout = input.image ? await loadVisionTimeout() + 1000 : 35_000;
    signal.throwIfAborted();
    const response = await post('/api/analyze', input, signal, timeout, Boolean(input.image));
    const value = response.content;
    if (validDocument(value) && locateIssues(value.rawText, value.issues).length === value.issues.length
      && (!input.rawText.trim() || value.rawText === input.rawText) && (!input.image || value.rawText.trim())) {
      return { ...value, notice: response.reason ? offlineNotice(response.reason, '完成检测') : value.notice };
    }
    if (input.image) throw new ImageAnalysisError('invalid_model_output');
  } catch (error) {
    if (signal.aborted || error instanceof ImageAnalysisError) throw error;
    if (input.image) throw new ImageAnalysisError(error instanceof Error && error.name === 'TimeoutError' ? 'upstream_timeout' : 'upstream_unavailable');
    reason = failureReason(error);
  }
  return { ...offlineAnalyze(input), notice: offlineNotice(reason, '完成检测') };
}

export async function askBuddy(input: ChatRequest, signal: AbortSignal) {
  let reason = fallbackDetails.invalid_model_output;
  try {
    const response = await post('/api/chat', { ...input, history: input.history.slice(-8) }, signal, 38_000);
    const reply = normalizeReply(response.content, input.document.issues.length);
    if (reply?.supplement) return { ...reply, notice: response.reason ? offlineNotice(response.reason, '生成追问建议') : undefined };
  } catch (error) {
    if (signal.aborted) throw error;
    reason = failureReason(error);
  }
  return { ...offlineChat(input), notice: offlineNotice(reason, '生成追问建议') };
}
