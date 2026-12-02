import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { hashPassword } from './auth.mjs';

const input = createInterface({ input: stdin, output: stdout, terminal: Boolean(stdin.isTTY) });
try {
  const password = await input.question('New owner password: ');
  stdout.write(`${await hashPassword(password)}\n`);
} finally {
  input.close();
}
