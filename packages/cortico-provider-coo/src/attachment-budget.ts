/** Bounds inline attachment bytes before a protocol expands them into base64 request strings. */
import { BaseProvider } from 'cortico/providers/base.ts';
import type { GenerateOptions, Generation } from 'cortico/core/generation.ts';
import type { Request } from 'cortico/protocol/open-responses/index.ts';
import type { ContextRecord } from 'cortico/protocol/open-responses/context.ts';
import type { CompatMediaOptions } from 'cortico/providers/transport/history.ts';
import { requestContext } from 'cortico/providers/transport/native-input.ts';

/** Raw bytes per request; base64 expands this to at most 43 MiB before JSON framing. */
export const INLINE_ATTACHMENT_MAX_BYTES = 32 * 1024 * 1024;

export const attachmentBudgetNote = (handle: string): string =>
  `[${handle} left out of this request: inline attachment budget exceeded; the stored attachment is unchanged]`;

/** Keeps the newest supported attachments that fit; the stored context and bytes are unchanged. */
export function budgetAttachments(
  context: readonly ContextRecord[],
  media: CompatMediaOptions,
  accepts: (mime: string) => boolean,
  maxBytes = INLINE_ATTACHMENT_MAX_BYTES,
): readonly ContextRecord[] {
  if (!media.enabled()) return context;
  let remaining = maxBytes;
  let limited: ContextRecord[] | undefined;
  for (let i = context.length - 1; i >= 0; i--) {
    const entry = context[i];
    const { item } = entry;
    if (item.type !== 'message' && item.type !== 'function_call_output') continue;
    const blobs = entry.context.blobs ?? [];
    const omitted = new Set<number>();
    for (let j = blobs.length - 1; j >= 0; j--) {
      const ref = blobs[j];
      if (!accepts(ref.mime)) continue;
      const bytes = media.read(ref.handle);
      if (!bytes) continue;
      if (bytes.length <= remaining) remaining -= bytes.length;
      else omitted.add(j);
    }
    if (!omitted.size) continue;
    const note = blobs.flatMap((ref, j) => omitted.has(j) ? [attachmentBudgetNote(ref.handle)] : []).join('\n');
    const updated = item.type === 'message'
      ? { ...item, content: typeof item.content === 'string' ? `${item.content}\n${note}` : [...item.content, { type: 'input_text' as const, text: `\n${note}` }] }
      : { ...item, output: typeof item.output === 'string' ? `${item.output}\n${note}` : [...item.output, { type: 'input_text' as const, text: `\n${note}` }] };
    limited ??= [...context];
    limited[i] = { ...entry, item: updated as typeof item, context: { ...entry.context, blobs: blobs.filter((_, j) => !omitted.has(j)) } };
  }
  return limited ?? context;
}

/** Fallback for histories whose inline media would exhaust request serialization memory. */
export class AttachmentBudgetFallback extends BaseProvider {
  constructor(private readonly inner: BaseProvider, private readonly media: CompatMediaOptions, private readonly accepts: (mime: string) => boolean) {
    super();
  }

  respond(request: Request, options: GenerateOptions = {}): Promise<Generation> {
    const context = budgetAttachments(requestContext(request, options), this.media, this.accepts);
    return this.inner.respond(request, { ...options, context });
  }
}
