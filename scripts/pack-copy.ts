import { cpSync } from 'node:fs';

export function copyPackTree(source: string, destination: string): void {
  cpSync(source, destination, {
    recursive: true,
    filter: (path) => !path.endsWith('.map'),
  });
}
