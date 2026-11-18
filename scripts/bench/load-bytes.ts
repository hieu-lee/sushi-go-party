/**
 * What a first visit downloads from a production server, as a browser asks for it (Accept-Encoding: gzip, deflate,
 * br, zstd): `/`, the /assets/ files the HTML links, the fonts the CSS names, the textures the bundle names, and every
 * public avatar and icon. Prints the wire bytes (bodies are not decoded), the encodings and the Cache-Control of each
 * kind, and how many responses a reload would have to revalidate (one round trip each).
 *   pnpm exec tsx scripts/bench/load-bytes.ts http://127.0.0.1:PORT [--list]
 */
import { readdirSync } from 'node:fs';
import { get } from 'node:http';
import { join } from 'node:path';

const base = process.argv[2] ?? 'http://127.0.0.1:5173';
const root = join(import.meta.dirname, '../../public');

interface Fetched {
  path: string;
  status: number;
  bytes: number;
  encoding: string;
  cache: string;
  body: Buffer;
}
const fetchRaw = (path: string): Promise<Fetched> =>
  new Promise((resolve, reject) => {
    get(new URL(path, base), { headers: { 'Accept-Encoding': 'gzip, deflate, br, zstd' } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        resolve({ path, status: res.statusCode ?? 0, bytes: body.length, encoding: String(res.headers['content-encoding'] ?? 'identity'), cache: String(res.headers['cache-control'] ?? ''), body });
      });
    }).on('error', reject);
  });
const decoded = async (f: Fetched): Promise<string> => {
  const { brotliDecompressSync, gunzipSync } = await import('node:zlib');
  return (f.encoding === 'br' ? brotliDecompressSync(f.body) : f.encoding === 'gzip' ? gunzipSync(f.body) : f.body).toString();
};

const html = await fetchRaw('/');
const linked = [...(await decoded(html)).matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]!);
const all: Fetched[] = [html];
const seen = new Set<string>(['/']);
const take = async (path: string) => {
  if (seen.has(path)) return;
  seen.add(path);
  all.push(await fetchRaw(path));
};
for (const path of linked) await take(path);
for (const f of all.slice()) {
  if (f.path.endsWith('.css')) for (const m of (await decoded(f)).matchAll(/url\("?(\/[^")]+)"?\)/g)) await take(m[1]!);
  if (f.path.endsWith('.js')) for (const m of (await decoded(f)).matchAll(/\/?(assets\/textures\/[\w.-]+)/g)) await take(`/${m[1]}`);
}
for (const dir of ['avatars', 'icons']) for (const name of readdirSync(join(root, dir))) await take(`/${dir}/${name}`);

const kind = (path: string) => (path === '/' ? 'html' : /^\/assets\/[^/]+\.(js|css)$/.test(path) ? path.split('.').at(-1)! : path.startsWith('/assets/textures/') ? 'textures' : path.split('/')[1]!);
const groups = new Map<string, { n: number; bytes: number; encodings: Set<string>; cache: Set<string> }>();
for (const f of all) {
  if (process.argv.includes('--list')) console.log(f.status, String(f.bytes).padStart(8), f.encoding.padEnd(8), f.cache.padEnd(36), f.path);
  const g = groups.get(kind(f.path)) ?? { n: 0, bytes: 0, encodings: new Set(), cache: new Set() };
  g.n += 1;
  g.bytes += f.bytes;
  g.encodings.add(f.encoding);
  g.cache.add(f.cache);
  groups.set(kind(f.path), g);
}
for (const [k, g] of groups) console.log(`${k.padEnd(9)} ${String(g.n).padStart(3)} files ${String(g.bytes).padStart(9)} B  ${[...g.encodings].join(',').padEnd(14)} ${[...g.cache].join(' | ')}`);
const revalidated = all.filter((f) => !/max-age=[1-9]/.test(f.cache)).length;
console.log(`${all.length} requests, ${all.reduce((s, f) => s + f.bytes, 0)} bytes on the wire, ${all.filter((f) => f.status !== 200).length} not 200, ${revalidated} revalidated on reload`);
