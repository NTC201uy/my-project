// Browser-Native Semantic Vector Memory (IndexedDB + Gemini text-embedding-004 + Cosine Similarity RAG)
// Falls back cleanly to deterministic local 128-dim semantic hash embeddings when no key is set.

export interface VectorMemoryRecord {
  id: string;
  text: string;
  vector: number[];
  embeddingModel: 'gemini-embedding' | 'local-hash-128';
  createdAt: number;
}

export interface MemorySearchHit {
  record: VectorMemoryRecord;
  score: number;
}

const DB_NAME = 'animate_neural_rag_v1';
const STORE_NAME = 'vectors';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function normalize(vec: number[]): number[] {
  let norm = 0;
  for (let i = 0; i < vec.length; i += 1) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  return vec.map((v) => v / norm);
}

/** Fast deterministic 128-dim word + trigram semantic projection for zero-latency offline RAG. */
function localEmbed128(text: string): number[] {
  const vec = new Array<number>(128).fill(0);
  const clean = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
  const tokens = clean.split(/\s+/).filter((w) => w.length >= 2);

  for (const tok of tokens) {
    let h = 2166136261;
    for (let i = 0; i < tok.length; i += 1) {
      h ^= tok.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    vec[Math.abs(h) % 128] += 1.4;
    // Character trigrams capture morphological similarity
    for (let i = 0; i + 3 <= tok.length; i += 1) {
      const tri = tok.slice(i, i + 3);
      let th = 5381;
      for (let j = 0; j < tri.length; j += 1) th = ((th << 5) + th) ^ tri.charCodeAt(j);
      vec[Math.abs(th) % 128] += 0.55;
    }
  }
  return normalize(vec);
}

async function computeEmbedding(
  text: string,
  geminiKey?: string,
): Promise<{ vector: number[]; model: 'gemini-embedding' | 'local-hash-128' }> {
  const key = geminiKey?.trim();
  if (key) {
    try {
      const res = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models/text-embedding-004:embedContent',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            model: 'models/text-embedding-004',
            content: { parts: [{ text }] },
          }),
        },
      );
      if (res.ok) {
        const data = (await res.json()) as { embedding?: { values?: number[] } };
        if (Array.isArray(data.embedding?.values) && data.embedding.values.length > 0) {
          return { vector: normalize(data.embedding.values), model: 'gemini-embedding' };
        }
      }
    } catch {
      // fall through cleanly to local 128-dim semantic embedding
    }
  }
  return { vector: localEmbed128(text), model: 'local-hash-128' };
}

function cosine(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  for (let i = 0; i < len; i += 1) dot += a[i] * b[i];
  return dot;
}

class SemanticMemoryStore {
  private cache: VectorMemoryRecord[] = [];
  private loaded = false;

  async loadAll(): Promise<VectorMemoryRecord[]> {
    if (this.loaded) return this.cache;
    if (typeof indexedDB === 'undefined') return this.cache;
    try {
      const db = await openDb();
      const records = await new Promise<VectorMemoryRecord[]>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve((req.result as VectorMemoryRecord[]) ?? []);
        req.onerror = () => reject(req.error);
      });
      this.cache = records;
      this.loaded = true;
    } catch {
      this.loaded = true;
    }
    return this.cache;
  }

  async upsert(text: string, geminiKey?: string): Promise<VectorMemoryRecord> {
    await this.loadAll();
    const clean = text.trim();
    const existing = this.cache.find((r) => r.text.toLowerCase() === clean.toLowerCase());
    if (existing) return existing;

    const { vector, model } = await computeEmbedding(clean, geminiKey);
    const rec: VectorMemoryRecord = {
      id: `mem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      text: clean,
      vector,
      embeddingModel: model,
      createdAt: Date.now(),
    };
    this.cache = [...this.cache, rec].slice(-120);

    if (typeof indexedDB !== 'undefined') {
      try {
        const db = await openDb();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put(rec);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } catch {
        // keep in-memory cache
      }
    }
    return rec;
  }

  async search(query: string, topK = 6, geminiKey?: string): Promise<MemorySearchHit[]> {
    await this.loadAll();
    if (this.cache.length === 0 || !query.trim()) return [];
    const { vector, model } = await computeEmbedding(query, geminiKey);

    const hits: MemorySearchHit[] = [];
    for (const record of this.cache) {
      // Match embedding spaces cleanly (if mixed models exist, compare using local projection)
      const score =
        record.embeddingModel === model && record.vector.length === vector.length
          ? cosine(vector, record.vector)
          : cosine(localEmbed128(query), localEmbed128(record.text));
      if (score > 0.12) hits.push({ record, score });
    }
    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, topK);
  }

  async clear(): Promise<void> {
    this.cache = [];
    if (typeof indexedDB === 'undefined') return;
    try {
      const db = await openDb();
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
      });
    } catch {
      // ignore
    }
  }
}

export const semanticMemory = new SemanticMemoryStore();
