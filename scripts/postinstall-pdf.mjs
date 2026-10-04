// Serve PDF.js assets locally; parsing and page previews never load third-party scripts.
import { copyFileSync, cpSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'node_modules/pdfjs-dist');
const { version } = JSON.parse(readFileSync(path.join(source, 'package.json'), 'utf8'));
const output = path.join(root, 'public/pdfjs', version);
mkdirSync(output, { recursive: true });
copyFileSync(path.join(source, 'legacy/build/pdf.worker.mjs'), path.join(output, 'pdf.worker.mjs'));
for (const directory of ['standard_fonts', 'cmaps', 'wasm']) cpSync(path.join(source, directory), path.join(output, directory), { recursive: true });
console.log('[pdfjs] Copied local worker, fonts and decoders for ' + version);
