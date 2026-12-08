// Keep userscripts safe when copied from a page or editor using Windows-1252.
// JavaScript expands the Unicode escapes before rendering HTML/CSS/text.
import { readFileSync, writeFileSync } from 'node:fs';

for (const filename of ['whatsapp-transcriber.user.js', 'whatsapp-transcriber-wa-bridge.user.js']) {
  const file = new URL(`../browser/${filename}`, import.meta.url);
  const source = readFileSync(file, 'utf8');
  const headerEnd = source.indexOf('// ==/UserScript==') + '// ==/UserScript=='.length;
  if (headerEnd < '// ==/UserScript=='.length) throw new Error(`Missing userscript header: ${filename}`);
  const header = source.slice(0, headerEnd).normalize('NFD').replace(/[^\x00-\x7f]/g, '');
  const body = source.slice(headerEnd).replace(/[^\x00-\x7f]/g, character =>
    `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const normalized = header + body;
  writeFileSync(file, normalized, 'utf8');
  const textFilename = filename.replace(/\.js$/, '.txt');
  writeFileSync(new URL(`../browser/${textFilename}`, import.meta.url), normalized, 'utf8');
  console.log(`Updated: ${filename} and ${textFilename}`);
}
