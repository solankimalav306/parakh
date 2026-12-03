import { config } from '../core/config';
import { q, q1 } from '../core/db';
import { encrypt, decrypt } from '../core/crypto';
import { resetModel } from './llm';

export type Provider = 'gemini' | 'openai' | 'ollama' | 'none';
export const DEFAULT_MODEL: Record<Provider, string> = { gemini: 'gemini-3.5-flash-lite', openai: 'gpt-4o-mini', ollama: 'llama3.2', none: '' };

const envProvider = config.llm.provider;

type Stored = { provider: Provider; model: string; baseUrl: string; apiKeyEnc: string };

/** Push stored settings into the live config. The model client rebuilds on its next use. */
function apply(s: { provider: Provider; model: string; baseUrl: string; apiKey: string }) {
  const c = config.llm;
  c.provider = s.provider;
  if (s.provider === 'gemini') { c.geminiKey = s.apiKey; c.geminiModel = s.model || DEFAULT_MODEL.gemini; }
  if (s.provider === 'openai') { c.openaiKey = s.apiKey; c.openaiModel = s.model || DEFAULT_MODEL.openai; c.openaiBaseUrl = s.baseUrl || undefined; }
  if (s.provider === 'ollama') { c.ollamaModel = s.model || DEFAULT_MODEL.ollama; c.ollamaUrl = s.baseUrl || 'http://localhost:11434'; }
  resetModel();
}

async function stored(): Promise<Stored | undefined> {
  return (await q1(`SELECT value FROM app_settings WHERE key='llm'`))?.value;
}

/** Settings saved in the UI win over environment variables. Called at boot. */
export async function loadLlmSettings() {
  const s = await stored();
  if (s) apply({ provider: s.provider, model: s.model, baseUrl: s.baseUrl, apiKey: s.apiKeyEnc ? decrypt(s.apiKeyEnc) : '' });
}

/** What the UI may see. The key itself never leaves the server. */
export async function viewLlmSettings() {
  const s = await stored();
  const c = config.llm;
  const provider = c.provider as Provider;
  const key = provider === 'gemini' ? c.geminiKey : provider === 'openai' ? c.openaiKey : '';
  return {
    provider,
    model: provider === 'gemini' ? c.geminiModel : provider === 'openai' ? c.openaiModel : provider === 'ollama' ? c.ollamaModel : '',
    baseUrl: provider === 'openai' ? c.openaiBaseUrl ?? '' : provider === 'ollama' ? c.ollamaUrl : '',
    hasKey: !!key,
    keyHint: key ? '••••' + key.slice(-4) : '',
    source: s ? 'ui' : envProvider !== 'none' ? 'env' : 'none',
    defaults: DEFAULT_MODEL,
  };
}

export async function saveLlmSettings(input: { provider: Provider; model?: string; baseUrl?: string; apiKey?: string }) {
  const prev = await stored();
  // undefined = keep the saved key, empty string = clear it, anything else = replace it
  const prevKey = prev?.apiKeyEnc ? decrypt(prev.apiKeyEnc) : provider_key_from_config(input.provider);
  const apiKey = input.apiKey === undefined ? prevKey : input.apiKey.trim();
  const next = { provider: input.provider, model: (input.model ?? '').trim(), baseUrl: (input.baseUrl ?? '').trim(), apiKey };
  await q(
    `INSERT INTO app_settings(key, value) VALUES ('llm', $1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`,
    [{ provider: next.provider, model: next.model, baseUrl: next.baseUrl, apiKeyEnc: apiKey ? encrypt(apiKey) : '' }],
  );
  apply(next);
  return viewLlmSettings();
}

function provider_key_from_config(p: Provider): string {
  return p === 'gemini' ? config.llm.geminiKey : p === 'openai' ? config.llm.openaiKey : '';
}
