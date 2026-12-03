import { execFile } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import { config } from '../core/config';

const run = promisify(execFile);

export type OcrResult = { text: string; method: 'text-layer' | 'ocr-ocria-nano' | 'plain'; ms: number };

const IMAGE_EXT = /\.(png|jpe?g|tiff?|bmp|webp)$/i;

/**
 * Local, free document reading. LiteParse reads the PDF text layer directly; where there is none
 * (scans, images) it runs OCRia-nano (8.1M-param ONNX models on CPU). No data leaves the machine.
 */
export async function readDocument(file: string): Promise<OcrResult> {
  const t0 = Date.now();
  if (/\.txt$/i.test(file)) return { text: fs.readFileSync(file, 'utf8'), method: 'plain', ms: Date.now() - t0 };
  const bin = config.ocrBin;
  const lit = async (args: string[]) =>
    (await run(bin, ['parse', file, '--format', 'text', '-q', ...args], { maxBuffer: 20 * 1024 * 1024, timeout: 120000 })).stdout;

  if (!IMAGE_EXT.test(file)) {
    const direct = await lit(['--no-ocr']).catch(() => '');
    if (direct.replace(/\s/g, '').length >= 60) return { text: direct, method: 'text-layer', ms: Date.now() - t0 };
  }
  const text = await lit([]);
  return { text, method: 'ocr-ocria-nano', ms: Date.now() - t0 };
}
