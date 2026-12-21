// Copies the web app into www/, the folder the Android app is built from.
// The web app has no build step, so this is just a copy of the files it serves.
import { cpSync, rmSync, mkdirSync } from 'node:fs';

const FILES = ['index.html', 'manifest.webmanifest', 'css', 'fonts', 'icons', 'js'];
rmSync('www', { recursive: true, force: true });
mkdirSync('www');
for (const f of FILES) cpSync(f, `www/${f}`, { recursive: true });
console.log('Copied the web app into www/');
