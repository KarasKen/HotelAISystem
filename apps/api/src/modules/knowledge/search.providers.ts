export interface EmbeddingProvider {
  readonly name: string;
  embed(texts: string[]): Promise<number[][]>;
}

export interface RerankProvider {
  readonly name: string;
  rerank(query: string, documents: string[]): Promise<Array<{ index: number; score: number }>>;
}

/** No-op embedding — signals callers to fall back to keyword search. */
export class NullEmbeddingProvider implements EmbeddingProvider {
  readonly name = "null";
  async embed(_texts: string[]): Promise<number[][]> {
    return [];
  }
}

export class NullRerankProvider implements RerankProvider {
  readonly name = "null";
  async rerank(_query: string, documents: string[]) {
    return documents.map((_, index) => ({ index, score: 0 }));
  }
}

export function keywordScore(query: string, text: string): number {
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 1);
  if (!terms.length) return 0;
  const hay = text.toLowerCase();
  let hits = 0;
  for (const term of terms) {
    if (hay.includes(term)) hits += 1;
  }
  return hits / terms.length;
}
