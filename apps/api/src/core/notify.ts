import { q, q1 } from './db';

/**
 * Notifications: always an in-app alert, optionally a webhook (Slack / Microsoft Teams / any JSON endpoint).
 * Confidential items (conflicts of interest, sanctions) go to the compliance channel and are never sent to vendors.
 */

export type NotifyInput = { sandbox?: boolean; kind: 'conflict' | 'sanctions' | 'fraud' | 'review' | 'info'; severity: 'info' | 'warn' | 'high' | 'critical'; title: string; body: string; runId?: number };

export type NotifyConfig = { webhookUrl: string; kinds: string[]; owner: string };
export const DEFAULT_NOTIFY: NotifyConfig = { webhookUrl: '', kinds: ['conflict', 'sanctions', 'fraud'], owner: '' };

export async function notifyConfig(): Promise<NotifyConfig> {
  const r = await q1(`SELECT value FROM app_settings WHERE key='notify'`);
  return { ...DEFAULT_NOTIFY, ...(r?.value ?? {}) };
}
export async function saveNotifyConfig(c: Partial<NotifyConfig>) {
  const cur = await notifyConfig();
  const next = { ...cur, ...c };
  if (next.webhookUrl && !/^https:\/\//i.test(next.webhookUrl) && !/^http:\/\/localhost/i.test(next.webhookUrl)) throw new Error('Webhook URL must start with https://');
  await q(`INSERT INTO app_settings(key, value) VALUES ('notify', $1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`, [next]);
  return next;
}

async function post(url: string, n: NotifyInput, owner: string) {
  const text = `*${n.title}*\n${n.body}${owner ? `\nOwner: ${owner}` : ''}${n.runId ? `\nCase #${n.runId}` : ''}`;
  // "text" works for Slack and Teams incoming webhooks; the rest is for generic receivers
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, ...n }), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`Webhook answered ${r.status}`);
}

export async function notify(n: NotifyInput): Promise<void> {
  // de-duplicate: one alert per case and kind
  if (n.runId && (await q1(`SELECT 1 FROM notifications WHERE run_id=$1 AND kind=$2`, [n.runId, n.kind]))) return;
  const cfg = await notifyConfig();
  let delivered = 'in-app';
  if (cfg.webhookUrl && cfg.kinds.includes(n.kind) && !n.sandbox) {
    try { await post(cfg.webhookUrl, n, cfg.owner); delivered = 'in-app + webhook'; } catch (e: any) { delivered = `in-app (webhook failed: ${String(e.message).slice(0, 80)})`; }
  }
  await q(`INSERT INTO notifications(kind, severity, title, body, run_id, delivered) VALUES ($1,$2,$3,$4,$5,$6)`, [n.kind, n.severity, n.title, n.body, n.runId ?? null, delivered]);
}

export async function testWebhook() {
  const cfg = await notifyConfig();
  if (!cfg.webhookUrl) throw new Error('No webhook URL saved.');
  await post(cfg.webhookUrl, { kind: 'info', severity: 'info', title: 'Parakh test alert', body: 'If you can read this, conflict-of-interest and sanctions alerts will reach this channel.' }, cfg.owner);
  return { ok: true };
}
