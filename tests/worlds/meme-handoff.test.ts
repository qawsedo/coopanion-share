import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DESKTOP_PET } from '../../packages/cortico-world-desktop-pet/src/definition.ts';
import { DESKTOP_PET_DEFAULTS } from '../../packages/cortico-world-desktop-pet/src/config.ts';
import { DesktopPetWorld } from '../../packages/cortico-world-desktop-pet/src/world.ts';
import { FakePage } from '../../packages/cortico-world-desktop-pet/tests/helpers/page.ts';
import { ScriptedModel, startBot, triggerWorld } from '../../packages/cortico-world-desktop-pet/tests/helpers/harness.ts';
import { MEME_MANAGER } from '../../packages/cortico-world-meme-manager/src/definition.ts';
import { MemeManagerWorld } from '../../packages/cortico-world-meme-manager/src/world.ts';

const cleanup: Array<() => Promise<void>> = [];
const PNG_BYTES = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a8sAAAAASUVORK5CYII=', 'base64');
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose(); });

async function installedPack(): Promise<string> {
  const dataDir = await mkdtemp(join(tmpdir(), 'meme-handoff-'));
  cleanup.push(() => rm(dataDir, { recursive: true, force: true }));
  const pack = join(dataDir, 'meme-manager', 'packs', 'synthetic-pack');
  const category = join(pack, 'memes', 'greetings');
  await mkdir(category, { recursive: true });
  await writeFile(join(pack, 'manifest.json'), JSON.stringify({
    id: 'synthetic-pack', name: 'Synthetic pack', categories: { greetings: { name: 'Greetings' } },
  }));
  await writeFile(join(category, 'hello.png'), PNG_BYTES);
  return dataDir;
}

function managerDefinition(dataDir: string) {
  return {
    ...MEME_MANAGER,
    create: (ctx: Parameters<typeof MEME_MANAGER.create>[0]) => new MemeManagerWorld({ dataDir, timezone: ctx.timezone }),
  };
}

function petSection() {
  return {
    ...DESKTOP_PET_DEFAULTS,
    enabled: true,
    port: 0,
    window: { ...DESKTOP_PET_DEFAULTS.window, enabled: false },
    asr: { ...DESKTOP_PET_DEFAULTS.asr, enabled: false },
  };
}

const petOrigin = (world: DesktopPetWorld) => world.petUrl.replace(/\/pet$/, '');

describe('meme attachment handoff through Core', () => {
  it('shows the image and following speech from the same model response', async () => {
    const dataDir = await installedPack();
    const text = 'Here is your greeting.';
    const model = new ScriptedModel((turn) => {
      if (turn.n === 0) return { calls: [{ name: 'meme_show', args: { categoryRef: 'synthetic-pack/greetings' } }] };
      if (turn.n === 1) {
        const image = turn.records.flatMap((record) => record.context?.blobs ?? []).find((blob) => blob.mime === 'image/png');
        return { calls: [
          { name: 'pet_show_meme', args: { imageHandle: image?.handle ?? '' } },
          { name: 'pet_say', args: { script: text } },
        ] };
      }
      return { calls: [{ name: 'end_turn' }] };
    });
    const bot = await startBot({
      worlds: [DESKTOP_PET as never, managerDefinition(dataDir) as never], model,
      sections: { 'desktop-pet': petSection(), 'meme-manager': { enabled: true } },
    });
    cleanup.push(() => bot.stop());
    const world = bot.assembly.mounted.find((entry) => entry.id === 'desktop-pet') as unknown as DesktopPetWorld;
    const page = await FakePage.open(petOrigin(world));
    cleanup.push(() => page.close());
    page.send({ t: 'text', text: 'Greet me with a picture and words.' });
    const image = await page.next((message) => message.t === 'meme-show');
    page.send({ t: 'meme-shown', id: image.id, ok: true });
    await expect.poll(() => model.turns.length, { timeout: 20_000 }).toBeGreaterThanOrEqual(3);
    const speech = await page.next((message) => message.t === 'say');
    expect(JSON.stringify(speech.beats)).toContain(text);
    expect(JSON.stringify(model.turns[2].records)).not.toContain('[pet_say 没执行]');
  });

  it('passes selected image bytes from meme_show through Core to the connected pet page', async () => {
    const dataDir = await installedPack();
    let handle = '';
    const model = new ScriptedModel((turn) => {
      if (turn.n === 0) return { calls: [{ name: 'meme_show', args: { categoryRef: 'synthetic-pack/greetings' } }] };
      if (turn.n === 1) {
        const attachment = turn.records.flatMap((record) => record.context?.blobs ?? []).find((blob) => blob.mime === 'image/png');
        handle = attachment?.handle ?? '';
        return { calls: [{ name: 'pet_show_meme', args: { imageHandle: handle } }] };
      }
      return { calls: [{ name: 'end_turn' }] };
    });
    const bot = await startBot({
      worlds: [DESKTOP_PET as never, managerDefinition(dataDir) as never],
      model,
      sections: {
        'desktop-pet': petSection(),
        'meme-manager': { enabled: true },
      },
    });
    cleanup.push(() => bot.stop());
    const world = bot.assembly.mounted.find((entry) => entry.id === 'desktop-pet') as unknown as DesktopPetWorld;
    const page = await FakePage.open(petOrigin(world));
    cleanup.push(() => page.close());

    page.send({ t: 'text', text: 'Show me a greeting.' });
    const command = await page.next((message) => message.t === 'meme-show');
    expect(handle).toMatch(/^log:/);
    const response = await fetch(command.imageUrl as string);
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([...PNG_BYTES]);
    page.send({ t: 'meme-shown', id: command.id, ok: true });

    await expect.poll(() => model.turns.length, { timeout: 20_000 }).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(model.turns[2]?.records)).toContain('displayed beside the pet');
  });

  it('lets the model finish its text reply when no pet page is connected', async () => {
    const dataDir = await installedPack();
    let continued = false;
    const model = new ScriptedModel((turn) => {
      if (turn.n === 0) return { calls: [{ name: 'meme_show', args: { categoryRef: 'synthetic-pack/greetings' } }] };
      if (turn.n === 1) {
        const attachment = turn.records.flatMap((record) => record.context?.blobs ?? []).find((blob) => blob.mime === 'image/png');
        return { calls: [{ name: 'pet_show_meme', args: { imageHandle: attachment?.handle ?? '' } }] };
      }
      continued = true;
      return { text: 'I could not display the picture, but here is the answer.' };
    });
    const bot = await startBot({
      worlds: [triggerWorld('Start the reply.'), DESKTOP_PET as never, managerDefinition(dataDir) as never],
      model,
      sections: {
        'desktop-pet': petSection(),
        'meme-manager': { enabled: true },
      },
    });
    cleanup.push(() => bot.stop());

    await expect.poll(() => continued, { timeout: 20_000 }).toBe(true);
    const result = JSON.stringify(model.turns[2]?.records);
    expect(result).toContain('[pet_show_meme 没执行]');
    expect(result).toContain('没有连接');
  });
});
