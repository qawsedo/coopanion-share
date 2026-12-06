import type { ToolDef } from 'cortico/core/types.ts';

export const MEME_MANAGER_TOOL_DECLS: ReadonlyArray<Omit<ToolDef, 'handler'>> = [
  {
    name: 'meme_show',
    description: 'Selects one installed image from the requested pack category and returns it as an image attachment.',
    tags: ['act'],
    barrierAfter: true,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: { categoryRef: { type: 'string', description: 'Installed category reference in <packId>/<categoryKey> form.' } },
      required: ['categoryRef'],
    },
  },
];
