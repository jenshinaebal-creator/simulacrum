import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const files = [
  'server.js',
  'roleplay.js',
  'websearch.js',
  'public/app.js',
  'public/sw.js',
];

for (const file of files) {
  execFileSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'pipe' });
}

console.log('SYNTAX OK');
