export type PresetKey = 'jd' | 'rent' | 'tech';

export interface IssueItem {
  id: string;
  quote: string;
  title: string;
  truth: string;
  script: string;
  zhihuAuthor: string;
  zhihuQuote: string;
}

export interface SupplementItem {
  id: string;
  messageId: string;
  relatedIssueIndex?: number;
  title: string;
  summary: string;
  script?: string;
}

export interface AnalysisDocument {
  id: string;
  source: 'preset' | 'custom';
  presetKey?: PresetKey;
  title: string;
  targetRole: string;
  verdict: string;
  rawText: string;
  issues: IssueItem[];
  supplements: SupplementItem[];
  createdAt: number;
  notice?: string;
}

export interface AnalyzeRequest {
  title?: string;
  rawText: string;
  image?: { mimeType: 'image/png' | 'image/jpeg'; base64: string };
}

export interface ChatSupplement {
  title: string;
  summary: string;
  script: string;
  relatedIssueIndex: number | null;
}

export interface ChatReply {
  title: string;
  summary: string;
  script?: string;
  relatedIssueIndex?: number;
  supplement?: ChatSupplement;
  notice?: string;
}

export type ChatMessage = { id: string } & (
  { role: 'user'; text: string } | { role: 'assistant' } & ChatReply
);

export interface ChatRequest {
  document: AnalysisDocument;
  question: string;
  history: ChatMessage[];
  activeIssueIndex?: number;
}

export interface AuthUser { name: string; avatar: string }
export const presetKeys: PresetKey[] = ['jd', 'rent', 'tech'];
export const maxTextLength = 24_000;
export const maxImageBytes = 5 * 1024 * 1024;
export const defaultVisionTimeoutMs = 20_000;
