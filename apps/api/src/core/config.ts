import * as fs from 'fs';
import * as path from 'path';

// Tiny .env loader (repo root) so we need no extra dependency.
const ROOT = path.resolve(__dirname, '../../../../');
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

export const config = {
  root: ROOT,
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://parakh:parakh@localhost:5433/parakh',
  odoo: {
    url: process.env.ODOO_URL ?? 'http://localhost:8069',
    db: process.env.ODOO_DB ?? 'erp',
    user: process.env.ODOO_USER ?? 'admin',
    password: process.env.ODOO_PASSWORD ?? 'admin',
  },
  // HMAC key for privacy-preserving linkage and AES key for the redaction vault.
  secret: process.env.PARAKH_SECRET ?? 'dev-only-secret-change-me-please-32b',
  llm: {
    // provider: gemini | openai | ollama | none  (none => fully deterministic fallbacks)
    provider: (process.env.LLM_PROVIDER ?? (process.env.GEMINI_API_KEY ? 'gemini' : 'none')) as
      | 'gemini'
      | 'openai'
      | 'ollama'
      | 'none',
    geminiKey: process.env.GEMINI_API_KEY ?? '',
    geminiModel: process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite',
    openaiKey: process.env.OPENAI_API_KEY ?? '',
    openaiBaseUrl: process.env.OPENAI_BASE_URL ?? undefined,
    openaiModel: process.env.OPENAI_MODEL ?? 'gpt-4o-mini',
    ollamaUrl: process.env.OLLAMA_URL ?? 'http://localhost:11434',
    ollamaModel: process.env.OLLAMA_MODEL ?? 'llama3.2',
    // Free-tier protection: min ms between calls
    minIntervalMs: Number(process.env.LLM_MIN_INTERVAL_MS ?? 2500),
    // Per-run cost / call budget
    maxCallsPerRun: Number(process.env.LLM_MAX_CALLS_PER_RUN ?? 18),
  },
  ocrBin: process.env.OCR_BIN ?? path.join(ROOT, 'services/ocr/.venv/Scripts/lit.exe'),
  uploads: path.join(ROOT, 'data/uploads'),
  // replay: use bundled fixtures for external signals (deterministic demos). live: also try live APIs.
  // Sample runs pause briefly between stages so the live view can be watched. Real submissions never wait.
  demoPacingMs: Number(process.env.DEMO_PACING_MS ?? 700),
  externalMode: (process.env.EXTERNAL_MODE ?? 'replay') as 'replay' | 'live',
};
