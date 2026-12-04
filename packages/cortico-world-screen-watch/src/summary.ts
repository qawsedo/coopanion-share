import { readFile } from 'node:fs/promises';

export interface ScreenWatchBlob {
  bytes: Uint8Array;
  mime: 'image/png';
  name: string;
  fallbackText: string;
}

export interface ScreenWatchSummary {
  text: string;
  blobs: ScreenWatchBlob[];
}

interface DisplayRecord {
  id: string;
  name: string;
  width: number;
  height: number;
  fromAt: string;
  toAt: string;
  imagePath?: string;
  error?: string;
}

function displayRecord(value: unknown): DisplayRecord {
  if (!value || typeof value !== 'object') throw new Error('Invalid display record');
  const record = value as Partial<DisplayRecord>;
  if (typeof record.id !== 'string' || typeof record.name !== 'string'
    || !Number.isFinite(record.width) || !Number.isFinite(record.height)
    || typeof record.fromAt !== 'string' || typeof record.toAt !== 'string') {
    throw new Error('Invalid display record');
  }
  return record as DisplayRecord;
}

export async function loadBatchSummary(recordPath: string): Promise<ScreenWatchSummary> {
  const parsed: unknown = JSON.parse(await readFile(recordPath, 'utf8'));
  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as { displays?: unknown }).displays)) {
    throw new Error('Invalid screen-watch batch record');
  }
  const records = (parsed as { displays: unknown[] }).displays.map(displayRecord);
  const blobs: ScreenWatchBlob[] = [];
  const lines: string[] = [];

  for (const display of records) {
    if (display.error) {
      lines.push(`${display.name}: ${display.error}`);
      continue;
    }
    if (!display.imagePath) {
      lines.push(`${display.name}: no summary image was produced`);
      continue;
    }
    try {
      const bytes = await readFile(display.imagePath);
      const name = `${display.name}.png`;
      const fallbackText = `${display.name}, ${display.width} x ${display.height}, sampled from ${display.fromAt} to ${display.toAt}`;
      blobs.push({ bytes, mime: 'image/png', name, fallbackText });
      lines.push(`${fallbackText}.`);
    } catch (error) {
      lines.push(`${display.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return { text: lines.join('\n'), blobs };
}
