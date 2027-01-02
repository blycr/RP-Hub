import { access, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pages = ['index.html', 'character/index.html', 'novel/index.html'];

for (const file of [...pages, 'assets/js/data-services.js']) {
  const content = await readFile(path.join(root, file), 'utf8');
  for (const forbidden of ['cdn.tailwindcss.com', 'unpkg.com', 'cdn.jsdelivr.net', 'document.write']) {
    if (content.includes(forbidden)) throw new Error(file + ' still references ' + forbidden);
  }
  if (pages.includes(file)) {
    if (!content.includes('assets/vendor/')) throw new Error(file + ' does not use local vendor assets');
    if (content.includes('?t=' ) && content.includes('Date.now()')) throw new Error(file + ' still cache-busts local assets');
  }
}

for (const file of [
  'assets/vendor/tailwind.css',
  'assets/vendor/vue.global.prod.js',
  'assets/vendor/marked.umd.js',
  'assets/vendor/purify.min.js',
  'assets/vendor/Sortable.min.js',
  'assets/vendor/localforage.min.js',
  'assets/vendor/jquery.min.js',
]) {
  await access(path.join(root, file));
}
console.log('Static asset check passed.');
