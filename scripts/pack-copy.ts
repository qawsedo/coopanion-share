import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readlinkSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function copyPackTree(source: string, destination: string, filter: (path: string) => boolean = () => true): void {
  const copy = (from: string, to: string): void => {
    if (from.endsWith('.map') || !filter(from)) return;
    const stat = lstatSync(from);
    if (stat.isSymbolicLink()) {
      mkdirSync(dirname(to), { recursive: true });
      if (existsSync(to)) return;
      symlinkSync(readlinkSync(from), to, stat.isDirectory() ? 'junction' : 'file');
      return;
    }
    if (stat.isDirectory()) {
      mkdirSync(to, { recursive: true });
      for (const name of readdirSync(from)) copy(join(from, name), join(to, name));
      return;
    }
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
  };
  copy(source, destination);
}
