import { isRecord, normalizeReply } from '../../../shared/review';
import { validDocument, validSupplement } from '../aiService';
import type { AnalysisDocument, ChatMessage, SupplementItem } from '../../../src/types/factbuddy';

const key = 'factbuddy:workspace:1';
export interface SavedWorkspace {
  custom: AnalysisDocument[];
  threads: Record<string, ChatMessage[]>;
  supplements: Record<string, SupplementItem[]>;
  activeId: string;
}

function validMessage(value: unknown): value is ChatMessage {
  return isRecord(value) && typeof value.id === 'string' && (value.role === 'user'
    ? typeof value.text === 'string'
    : value.role === 'assistant' && (value.notice === undefined || typeof value.notice === 'string') && Boolean(normalizeReply(value, 10)));
}

function lists<T>(value: unknown, valid: (entry: unknown) => entry is T): Record<string, T[]> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([id, items]) => /^(preset|custom)-[\w-]+$/.test(id) && Array.isArray(items))
    .map(([id, items]) => [id, (items as unknown[]).filter(valid)]));
}

export function loadWorkspace(): SavedWorkspace {
  const empty: SavedWorkspace = { custom: [], threads: {}, supplements: {}, activeId: 'preset-jd' };
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (!isRecord(saved)) return empty;
    const custom = Array.isArray(saved.custom) ? saved.custom.filter(validDocument) : [];
    return { custom, threads: lists(saved.threads, validMessage), supplements: lists(saved.supplements, validSupplement),
      activeId: typeof saved.activeId === 'string' ? saved.activeId : empty.activeId };
  } catch { return empty; }
}

export function saveWorkspace(workspace: SavedWorkspace) {
  try { localStorage.setItem(key, JSON.stringify(workspace)); }
  catch { /* Private browsing and storage limits retain the current in-memory workspace. */ }
}
