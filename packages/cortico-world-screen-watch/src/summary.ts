import { readFile } from 'node:fs/promises';
import type { BlobInput } from 'cortico/core/types.ts';
import { SCREEN_WATCH_MODEL_TEXT as text } from './model-text.ts';

export interface DisplayBatchRecord {
  id: string;
  name: string;
  width: number;
  height: number;
  imagePath?: string;
  error?: string;
}

export interface CompletedBatchRecord {
  startedAt: string;
  endedAt: string;
  displays: DisplayBatchRecord[];
}

export interface ScreenWatchSummary {
  text: string;
  blobs: Extract<BlobInput, { bytes: Uint8Array }>[];
}

export async function loadScreenWatchSummary(batch: CompletedBatchRecord): Promise<ScreenWatchSummary> {
  const lines = [text.batch(batch.startedAt, batch.endedAt)];
  const blobs: ScreenWatchSummary['blobs'] = [];
  for (const display of batch.displays) {
    if (!display.imagePath) {
      lines.push(text.unavailable(display.id, display.name, display.error ?? 'no image was produced'));
      continue;
    }
    try {
      const bytes = await readFile(display.imagePath);
      const fallbackText = text.contactSheet(display.id, display.name, display.width, display.height);
      blobs.push({
        bytes,
        mime: 'image/jpeg',
        name: `screen-${display.id}.jpg`,
        fallbackText,
      });
      lines.push(text.captured(display.id, display.name, display.width, display.height));
      if (display.error) lines.push(text.partialFailure(display.id, display.name, display.error));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      lines.push(text.imageUnreadable(display.id, display.name, reason));
    }
  }
  return { text: lines.join('\n'), blobs };
}
