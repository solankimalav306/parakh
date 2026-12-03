/**
 * Local neural matching (free, CPU, no data leaves the machine):
 *  - bi-encoder (all-MiniLM-L6-v2): encode each name once -> vectors for pgvector candidate retrieval
 *  - cross-encoder (ms-marco-MiniLM-L-6-v2): joint scoring of a (query, candidate) pair, used to rerank
 * Both load lazily; if the models can't load (offline), callers fall back to lexical matching.
 */
let biEncoder: any = null;
let crossEncoder: any = null;
let tried = { bi: false, cross: false };

export async function embed(text: string): Promise<number[] | null> {
  try {
    if (!biEncoder && !tried.bi) {
      tried.bi = true;
      const { pipeline } = await import('@huggingface/transformers');
      biEncoder = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', { dtype: 'q8' });
    }
    if (!biEncoder) return null;
    const out = await biEncoder(text, { pooling: 'mean', normalize: true });
    return Array.from(out.data as Float32Array);
  } catch {
    return null;
  }
}

export async function crossScore(a: string, b: string): Promise<number | null> {
  try {
    if (!crossEncoder && !tried.cross) {
      tried.cross = true;
      const { pipeline } = await import('@huggingface/transformers');
      crossEncoder = await pipeline('text-classification', 'Xenova/ms-marco-MiniLM-L-6-v2', { dtype: 'q8' });
    }
    if (!crossEncoder) return null;
    const out = await crossEncoder({ text: a, text_pair: b }, { top_k: 1 });
    const r = Array.isArray(out) ? out[0] : out;
    // logit -> probability-ish via sigmoid when a raw score is returned
    return typeof r.score === 'number' ? r.score : null;
  } catch {
    return null;
  }
}

export const toPgVector = (v: number[]) => `[${v.map((x) => x.toFixed(6)).join(',')}]`;
