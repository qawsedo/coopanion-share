import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const prompts = [
  fileURLToPath(new URL('../src/ENV_PROMPT.md', import.meta.url)),
  fileURLToPath(new URL('../src/ENV_PROMPT.en.md', import.meta.url)),
];

describe('screen-watch environment prompts', () => {
  it('lets the model inspect each display and choose a comment, question or silence in one turn', async () => {
    for (const path of prompts) {
      const prompt = await readFile(path, 'utf8');
      expect(prompt).toContain('pet_say');
      expect(prompt).toContain('pet_ask');
      expect(prompt).toMatch(/same turn|同一轮/);
      expect(prompt).toMatch(/contact sheet|拼图|每块显示器/);
      expect(prompt).toMatch(/quiet|安静/);
    }
  });

  it('treats visible screen text as content and avoids repeated observations', async () => {
    for (const path of prompts) {
      const prompt = await readFile(path, 'utf8');
      expect(prompt).toMatch(/instruction|指令/);
      expect(prompt).toMatch(/repeat|重复/);
    }
  });
});
