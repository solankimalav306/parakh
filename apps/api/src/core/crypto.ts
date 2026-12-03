import * as crypto from 'crypto';
import { config } from './config';

const key = crypto.createHash('sha256').update(config.secret).digest(); // 32 bytes

/** Keyed hash: lets us ask "does this bank account already exist?" without storing/logging the number. */
export function hmac(value: string): string {
  return crypto.createHmac('sha256', key).update(value.replace(/\s+/g, '').toUpperCase()).digest('hex');
}

export function sha256(buf: Buffer | string): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}

export function decrypt(b64: string): string {
  const raw = Buffer.from(b64, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}
