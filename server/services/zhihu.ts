import { MemoryCache } from './cache';
import { isRecord } from '../../shared/review';

const origin = 'https://developer.zhihu.com';
export const record = (value: unknown): Record<string, unknown> => isRecord(value) ? value : {};
export const cleanText = (value: unknown) => typeof value === 'string'
  ? value.replace(/<\/?[a-z][^<>]*>/gi, '').replace(/\s+/g, ' ').trim() : '';

export interface CommunityResult { title: string; text: string; author: string; likes: number; authority: number }

export class ZhihuClient {
  private readonly searchCache = new MemoryCache<CommunityResult[]>(60 * 60_000);
  private limitedUntil = 0;
  readonly configured: boolean;

  constructor(private readonly secret: string, private readonly request: typeof fetch = fetch) {
    this.configured = Boolean(secret.trim());
  }

  async searchZhihu(query: string) {
    if (!this.configured) return [];
    const term = query.trim().replace(/\s+/g, ' ');
    const { value } = await this.searchCache.load(term, async () => {
      if (Date.now() < this.limitedUntil) throw new Error('Zhihu search rate-limited');
      const url = new URL('/api/v1/content/zhihu_search', origin);
      url.search = new URLSearchParams({ Query: term, Count: '10' }).toString();
      const response = await this.request(url, {
        method: 'GET', redirect: 'error', signal: AbortSignal.timeout(3_500),
        headers: {
          Authorization: 'Bearer ' + this.secret.trim(),
          'X-Request-Timestamp': String(Math.floor(Date.now() / 1000)),
          'Content-Type': 'application/json',
        },
      });
      const payload = record(await response.json());
      if (payload.Code === 30001 || response.status === 429) this.limitedUntil = Date.now() + 120_000;
      if (!response.ok || payload.Code !== 0) throw new Error('Zhihu search unavailable');
      const rows = record(payload.Data).Items;
      if (!Array.isArray(rows)) return [];
      return rows.map(row => {
        const item = record(row);
        return {
          title: cleanText(item.Title), text: cleanText(item.ContentText), author: cleanText(item.AuthorName),
          likes: Number(item.VoteUpCount) || 0, authority: Number(item.AuthorityLevel) || 0,
        };
      }).filter(item => item.title && item.text && item.author && item.likes > 1)
        .sort((a, b) => Math.log2(1 + b.likes) - Math.log2(1 + a.likes) + 1.5 * (b.authority - a.authority));
    });
    return value;
  }
}

