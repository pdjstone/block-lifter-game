// npm run build (node build.ts)  -> index.html + game.js (GitHub Pages; loads levels/levels.js)
// node build.ts --single         -> dist/single.html with the game and levels inlined (for a one-file preview)
// esbuild strips the types; npm run typecheck checks them.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
const single = process.argv.includes('--single');
const out = await build({ entryPoints: ['src/main.ts'], bundle: true, minify: true, format: 'iife', write: false, legalComments: 'none' });
const js = out.outputFiles[0].text;
let html = readFileSync('src/shell.html', 'utf8');
if (single) {
  const lv = readFileSync('levels/levels.js', 'utf8');
  html = html.replace('<!--LEVELS-->', () => '<script>' + lv + '</script>').replace('<!--GAME-->', () => '<script>' + js.replace(/<\/script/g, '<\\/script') + '</script>');
  mkdirSync('dist', { recursive: true });
  writeFileSync('dist/single.html', html);
  console.log('dist/single.html', html.length);
} else {
  const v = createHash('sha1').update(js).digest('hex').slice(0, 10);
  writeFileSync('game.js', js);
  html = html.replace('<!--LEVELS-->', `<script src="levels/levels.js?v=${createHash('sha1').update(readFileSync('levels/levels.js')).digest('hex').slice(0, 10)}"></script>`).replace('<!--GAME-->', `<script src="game.js?v=${v}"></script>`);
  writeFileSync('index.html', html);
  console.log('index.html, game.js', js.length);
}
