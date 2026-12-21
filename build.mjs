import * as esbuild from 'esbuild';
import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const out = 'docs';
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/assets`, { recursive: true });
cpSync('public', out, { recursive: true });

const opts = {
  entryPoints: ['src/main.js'],
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['es2020', 'safari14'],
  outfile: `${out}/assets/app.js`,
  legalComments: 'none',
};

if (process.argv.includes('--serve')) {
  const ctx = await esbuild.context(opts);
  await ctx.watch();
  const { port } = await ctx.serve({ servedir: out, port: 5173 });
  console.log(`http://localhost:${port}`);
} else {
  await esbuild.build(opts);
  // Cache-bust: phones keep old app.js/styles.css otherwise.
  const ver = (f) => createHash('sha1').update(readFileSync(`${out}/${f}`)).digest('hex').slice(0, 8);
  const html = readFileSync(`${out}/index.html`, 'utf8')
    .replace('assets/app.js', `assets/app.js?v=${ver('assets/app.js')}`)
    .replace('styles.css', `styles.css?v=${ver('styles.css')}`);
  writeFileSync(`${out}/index.html`, html);
  console.log('built to docs/');
}
