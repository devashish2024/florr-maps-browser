// Small weighted LRU. The newest working item may exceed the budget by itself;
// in that case it is the only retained item. Active-map correctness wins.
export class BudgetCache {
  constructor({ maxEntries = 4, maxBytes = 64 * 1024 * 1024, retainOversized = true, dispose = () => {} } = {}) {
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
    this.dispose = dispose;
    this.retainOversized = retainOversized;
    this.entries = new Map();
    this.bytes = 0;
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
  }
  get(key) {
    const entry = this.entries.get(key);
    if (!entry) { this.misses++; return undefined; }
    this.hits++;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }
  set(key, value, bytes = 0) {
    this.delete(key);
    if (!this.retainOversized && bytes > this.maxBytes) return value;
    this.entries.set(key, { value, bytes });
    this.bytes += bytes;
    while (this.entries.size > 1 && (this.entries.size > this.maxEntries || this.bytes > this.maxBytes)) {
      this.delete(this.entries.keys().next().value);
      this.evictions++;
    }
    return value;
  }
  delete(key) {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.bytes -= entry.bytes;
    this.entries.delete(key);
    this.dispose(entry.value, key);
  }
  clear() { for (const key of this.entries.keys()) this.delete(key); }
  snapshot() { return { entries: this.entries.size, bytes: this.bytes, hits: this.hits, misses: this.misses, evictions: this.evictions }; }
}
