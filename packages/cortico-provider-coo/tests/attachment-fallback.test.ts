/**
 * The `coo` module's clients behind Cortico's `AttachmentFallback`, called through `ProviderRegistry.bind`
 * as Core calls them, on every protocol against a local fake service that refuses a request by its body.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nullLogger } from 'cortico/core/util.ts';
import type { BlobRef, LLMProviderEntry } from 'cortico/core/types.ts';
import type { Request } from 'cortico/protocol/open-responses/index.ts';
import { message, type ContextRecord } from 'cortico/protocol/open-responses/context.ts';
import { blobLine } from 'cortico/core/blobs.ts';
import { ProviderRegistry } from 'cortico/providers/registry.ts';
import { attachmentLeftOut } from 'cortico/providers/transport/attachment-fallback.ts';
import COO from '../src/index.ts';
import { PROTOCOLS, type Protocol } from '../src/vendors.ts';

const IMAGE = Buffer.from('an image the service cannot decode');
const IMAGE_DATA = IMAGE.toString('base64');
const picture: BlobRef = { handle: 'log:0123456789abcdef0123.png', mime: 'image/png', name: 'big.png', fallbackText: 'Image' };
const withPicture = message('user', `看这张\n${blobLine(picture)}`, { blobs: [picture] });
const PDF = Buffer.from('%PDF a document the service will not take');
const document: BlobRef = { handle: 'log:0123456789abcdef0124.pdf', mime: 'application/pdf', name: 'big.pdf', fallbackText: 'PDF' };
const withDocument = message('user', `看这份\n${blobLine(document)}`, { blobs: [document] });

const REPLIES: Record<string, object> = {
  '/responses': { id: 'r1', object: 'response', model: 'm', status: 'completed', created_at: 1, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
    output: [{ type: 'message', id: 'm1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'ok', annotations: [] }] }] },
  '/chat/completions': { id: 'c1', model: 'm', choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } },
  '/v1/messages': { id: 'msg_1', type: 'message', role: 'assistant', model: 'm', content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn',
    stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } },
  '/models/m:generateContent': { candidates: [{ content: { role: 'model', parts: [{ text: 'ok' }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } },
};

let server: Server | null = null;
afterEach(() => { server?.close(); server = null; });

/** A fake service that answers 400 to the requests `refuse` picks. */
async function service(refuse: (body: string) => boolean): Promise<{ url: string; bodies: string[] }> {
  const bodies: string[] = [];
  server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    bodies.push(body);
    if (refuse(body)) return res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'invalid parameter' } }));
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(REPLIES[(req.url ?? '').split('?')[0]!] ?? {}));
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()));
  return { url: `http://127.0.0.1:${(server!.address() as { port: number }).port}`, bodies };
}

const carriesImage = (body: string) => body.includes(IMAGE_DATA);

/** Sends `context` through the registry's client for an endpoint of `protocol`. */
function ask(url: string, protocol: Protocol, context: ContextRecord[], readBlob = (handle: string) => (handle === picture.handle ? IMAGE : handle === document.handle ? PDF : null)) {
  const root = mkdtempSync(join(tmpdir(), 'coo-image-'));
  mkdirSync(join(root, 'x'));
  writeFileSync(join(root, 'x', '.env'), 'COO_TEST_KEY=sk-test\n');
  const entry: LLMProviderEntry = { kind: 'coo', baseUrl: url, secret: 'COO_TEST_KEY', options: { protocol }, spec: { model: 'm', thinking: false }, multimodal: true };
  const registry = new ProviderRegistry(() => ({ x: entry }), {
    stateRoot: root, keepThinking: () => true, log: nullLogger(),
    readBlob,
  }, [COO]);
  return registry.bind('x').respond({ model: 'm', input: [] } as unknown as Request, { context });
}

describe('a request the model service refuses, sent through the registry', () => {
  it('keeps the newest images within the inline budget and preserves the stored context', async () => {
    const { url, bodies } = await service(() => false);
    const bytes = Buffer.alloc(20 * 1024 * 1024, 1);
    const older = { ...picture, handle: 'log:older.png' };
    const newer = { ...picture, handle: 'log:newer.png' };
    const context = [
      message('user', `earlier picture\n${blobLine(older)}`, { blobs: [older] }),
      message('user', `recent picture\n${blobLine(newer)}`, { blobs: [newer] }),
      withPicture,
    ];
    const stored = structuredClone(context);
    const out = await ask(url, 'responses', context, handle => handle === picture.handle ? IMAGE : bytes);
    expect(out.attempts.map(a => a.status)).toEqual([200]);
    const input = JSON.parse(bodies[0]).input as Array<{ content: Array<{ type: string; text?: string; image_url?: string }> }>;
    expect(input[0].content.some(p => p.type === 'input_image')).toBe(false);
    expect(input[0].content.map(p => p.text ?? '').join('')).toContain('inline attachment budget');
    expect(input[1].content.some(p => p.type === 'input_image')).toBe(true);
    expect(input[2].content.some(p => p.image_url?.includes(IMAGE_DATA))).toBe(true);
    expect(context).toEqual(stored);
  });

  it('sends a request with oversized history after marking older attachments as omitted', async () => {
    const { url, bodies } = await service(() => false);
    const bytes = Buffer.alloc(20 * 1024 * 1024, 1);
    const oldImage = { ...picture, handle: 'log:history.png' };
    const newImage = { ...picture, handle: 'log:recent.png' };
    const context = [
      message('user', `history\n${blobLine(oldImage)}`, { blobs: [oldImage] }),
      message('user', `recent\n${blobLine(newImage)}`, { blobs: [newImage] }),
      withPicture,
    ];
    const result = await ask(url, 'responses', context, handle => handle === picture.handle ? IMAGE : bytes);
    const wire = bodies[0]!;
    expect(result.attempts.map(a => a.status)).toEqual([200]);
    expect(wire.length).toBeLessThan(50 * 1024 * 1024);
    expect(wire).toContain('inline attachment budget exceeded');
    expect(wire).toContain(IMAGE_DATA);
    expect(context[0]!.context.blobs).toEqual([oldImage]);
    expect(context[1]!.context.blobs).toEqual([newImage]);
  });

  it('goes out once more without its images on every protocol, each with its left-out line', async () => {
    const { url, bodies } = await service(carriesImage);
    for (const protocol of PROTOCOLS) {
      bodies.length = 0;
      const out = await ask(url, protocol, [withPicture]);
      expect(out.attempts.map((a) => a.status), protocol).toEqual([400, 200]);
      expect(bodies.map(carriesImage), protocol).toEqual([true, false]);
      expect(bodies[1], protocol).toContain(attachmentLeftOut(picture.handle));
    }
  });

  it('goes out once more without a PDF on the Gemini API, which sends PDFs inline', async () => {
    const carriesPdf = (body: string) => body.includes(PDF.toString('base64'));
    const { url, bodies } = await service(carriesPdf);
    const out = await ask(url, 'gemini', [withDocument]);
    expect(out.attempts.map((a) => a.status)).toEqual([400, 200]);
    expect(bodies.map(carriesPdf)).toEqual([true, false]);
    expect(bodies[1]).toContain(attachmentLeftOut(document.handle));
  });

  it('goes out once more without an image from an earlier batch, which every protocol still attaches', async () => {
    const { url, bodies } = await service(carriesImage);
    for (const protocol of PROTOCOLS) {
      bodies.length = 0;
      const out = await ask(url, protocol, [withPicture, message('assistant', '看到了'), message('user', '再看一眼')]);
      expect(out.attempts.map((a) => a.status), protocol).toEqual([400, 200]);
      expect(bodies.map(carriesImage), protocol).toEqual([true, false]);
    }
  });
});
