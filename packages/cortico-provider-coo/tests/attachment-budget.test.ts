import { describe, expect, it } from 'vitest';
import { functionResult, message } from 'cortico/protocol/open-responses/context.ts';
import type { BlobRef } from 'cortico/core/types.ts';
import { attachmentBudgetNote, budgetAttachments } from '../src/attachment-budget.ts';

const picture = (handle: string): BlobRef => ({ handle, mime: 'image/png', fallbackText: 'Image' });
const old = picture('log:old.png');
const recent = picture('log:recent.png');
const media = { enabled: () => true, read: () => Buffer.alloc(4) };
const accepts = (mime: string) => mime.startsWith('image/');

describe('inline attachment budget', () => {
  it('keeps all attachments at the byte limit', () => {
    const context = [message('user', 'pictures', { blobs: [old, recent] })];
    expect(budgetAttachments(context, media, accepts, 8)).toBe(context);
  });

  it('prefers the last attachment in a tool result without replacing its other content parts', () => {
    const result = functionResult('call', 'screenshot', { blobs: [old, recent] });
    result.item = { ...result.item, output: [{ type: 'input_text', text: 'screenshot' }, { type: 'input_image', image_url: 'https://example.test/image.png' }] } as typeof result.item;
    const before = structuredClone(result);
    const [limited] = budgetAttachments([result], media, accepts, 4);
    expect(limited.context.blobs).toEqual([recent]);
    expect(limited.item).toMatchObject({ output: [...(before.item as { output: unknown[] }).output, { type: 'input_text', text: `\n${attachmentBudgetNote(old.handle)}` }] });
    expect(result).toEqual(before);
  });

  it('ignores unavailable and unsupported attachments when counting bytes', () => {
    const unavailable = picture('log:missing.png');
    const pdf = { ...old, handle: 'log:file.pdf', mime: 'application/pdf' };
    const context = [message('user', 'files', { blobs: [recent, unavailable, pdf] })];
    expect(budgetAttachments(context, { ...media, read: h => h === unavailable.handle ? null : Buffer.alloc(4) }, accepts, 4)).toBe(context);
  });

  it('does not read media when multimodal input is disabled', () => {
    const context = [message('user', 'picture', { blobs: [old] })];
    expect(budgetAttachments(context, { enabled: () => false, read: () => { throw new Error('unexpected read'); } }, accepts, 0)).toBe(context);
  });

  it('leaves out an oversized newest attachment while retaining a smaller earlier one', () => {
    const context = [message('user', 'small', { blobs: [old] }), message('user', 'large', { blobs: [recent] })];
    const limited = budgetAttachments(context, { ...media, read: h => Buffer.alloc(h === recent.handle ? 5 : 4) }, accepts, 4);
    expect(limited[0]).toBe(context[0]);
    expect(limited[1].context.blobs).toEqual([]);
    expect(limited[1].item).toMatchObject({ content: [{ type: 'input_text', text: 'large' }, { type: 'input_text', text: `\n${attachmentBudgetNote(recent.handle)}` }] });
    expect(budgetAttachments([context[1]], media, accepts, 4)[0]).toBe(context[1]);
  });
});
