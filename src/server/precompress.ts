import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

/**
 * Build step: writes `<file>.br` and `<file>.gz` next to every text file of the production build, for app.ts's static
 * handler to serve by Accept-Encoding. Compressing once here at the highest levels costs nothing per request (brotli 11
 * on the bundle takes seconds, far too slow to do on the fly). A variant that saves under 10% is not written.
 * Runs as the last step of `pnpm build`:
 *   tsx src/server/precompress.ts dist
 */
const COMPRESSIBLE = /\.(?:js|css|html|svg|json|txt|ttf|otf)$/;

export function precompress(root: string): { raw: number; br: number; gz: number } {
  const total = { raw: 0, br: 0, gz: 0 };
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        walk(path);
        continue;
      }
      if (!COMPRESSIBLE.test(name)) continue;
      const data = readFileSync(path);
      const br = brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } });
      const gz = gzipSync(data, { level: 9 });
      total.raw += data.length;
      for (const [suffix, packed] of [['br', br], ['gz', gz]] as const) {
        const kept = packed.length < data.length * 0.9;
        if (kept) writeFileSync(`${path}.${suffix}`, packed);
        total[suffix] += kept ? packed.length : data.length;
      }
    }
  };
  walk(root);
  return total;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { raw, br, gz } = precompress(process.argv[2] ?? 'dist');
  console.log(`precompress: ${raw} B -> br ${br} B, gzip ${gz} B`);
}
