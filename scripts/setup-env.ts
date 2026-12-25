import { readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';

try {
  const example = await readFile(new URL('../.env.example', import.meta.url), 'utf8');
  const content = example.replace('replace-with-a-long-random-secret', randomBytes(48).toString('hex'));
  await writeFile(new URL('../.env', import.meta.url), content, { flag: 'wx', mode: 0o600 });
  console.log('Created .env with local database settings and a random signing secret.');
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  console.log('An existing .env is already configured.');
}
