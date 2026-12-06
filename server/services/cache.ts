interface Entry<T> { value: T; expires: number }
export interface CacheResult<T> { value: T; status: 'live' | 'cached' | 'stale' }

export class MemoryCache<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private readonly pending = new Map<string, Promise<T>>();

  constructor(private readonly ttl: number, private readonly now = Date.now, private readonly limit = 256) {}

  fresh(key: string): T | undefined {
    const entry = this.entries.get(key);
    return entry && entry.expires > this.now() ? entry.value : undefined;
  }

  stale(key: string): T | undefined {
    return this.entries.get(key)?.value;
  }

  set(key: string, value: T) {
    this.entries.delete(key);
    this.entries.set(key, { value, expires: this.now() + this.ttl });
    if (this.entries.size > this.limit) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
  }

  async load(key: string, fetchValue: () => Promise<T>, useStale = true): Promise<CacheResult<T>> {
    const hit = this.fresh(key);
    if (hit !== undefined) return { value: hit, status: 'cached' };
    let task = this.pending.get(key);
    const shared = Boolean(task);
    if (!task) {
      task = Promise.resolve().then(fetchValue).then(value => {
        this.set(key, value);
        return value;
      }).finally(() => this.pending.delete(key));
      this.pending.set(key, task);
    }
    try {
      return { value: await task, status: shared ? 'cached' : 'live' };
    } catch (error) {
      const stale = this.stale(key);
      if (useStale && stale !== undefined) return { value: stale, status: 'stale' };
      throw error;
    }
  }
}
