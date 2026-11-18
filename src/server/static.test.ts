import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { createSushiServer, type SushiServer } from './app';
import { precompress } from './precompress';

const BUNDLE = `console.log(${JSON.stringify('sushi '.repeat(400))});`;

describe('production static files', () => {
  let root = '';
  let server: SushiServer;
  let url = '';

  before(async () => {
    root = mkdtempSync(join(tmpdir(), 'sushi-static-'));
    mkdirSync(join(root, 'dist/assets/textures'), { recursive: true });
    writeFileSync(join(root, 'dist/index.html'), `<!doctype html><script src="/assets/index-aTb2F8xl.js"></script>${' '.repeat(2000)}`);
    writeFileSync(join(root, 'dist/assets/index-aTb2F8xl.js'), BUNDLE);
    writeFileSync(join(root, 'dist/assets/textures/wave.jpeg'), Buffer.alloc(64, 7));
    precompress(join(root, 'dist'));
    server = createSushiServer({ mode: 'production', root });
    url = (await server.listen(0, '127.0.0.1')).url;
  });

  after(async () => {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  });

  const fetchRaw = (path: string, acceptEncoding?: string) =>
    new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }>((resolve, reject) => {
      get(new URL(path, url), { headers: acceptEncoding ? { 'Accept-Encoding': acceptEncoding } : {} }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      }).on('error', reject);
    });

  it('serves the hashed bundle precompressed, by Accept-Encoding, cached for good', async () => {
    const br = await fetchRaw('/assets/index-aTb2F8xl.js', 'gzip, deflate, br, zstd');
    assert.equal(br.headers['content-encoding'], 'br');
    assert.equal(br.headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.equal(br.headers.vary, 'Accept-Encoding');
    assert.equal(brotliDecompressSync(br.body).toString(), BUNDLE);

    const gz = await fetchRaw('/assets/index-aTb2F8xl.js', 'gzip');
    assert.equal(gz.headers['content-encoding'], 'gzip');
    assert.equal(gunzipSync(gz.body).toString(), BUNDLE);

    const plain = await fetchRaw('/assets/index-aTb2F8xl.js');
    assert.equal(plain.headers['content-encoding'], undefined);
    assert.equal(plain.body.toString(), BUNDLE);
  });

  it('never sends an encoding the request refuses', async () => {
    const cases: [string, string | undefined][] = [
      ['gzip;q=1, br;q=0', 'gzip'],
      ['br;q=0, gzip;q=0, identity;q=1', undefined],
      ['*;q=0.5, br;q=0', 'gzip'],
      ['*', 'br'],
      ['identity', undefined],
      ['BR;Q=0.8', 'br'],
    ];
    for (const [accept, expected] of cases) {
      const res = await fetchRaw('/assets/index-aTb2F8xl.js', accept);
      assert.equal(res.headers['content-encoding'], expected, accept);
      const body = expected === 'br' ? brotliDecompressSync(res.body) : expected === 'gzip' ? gunzipSync(res.body) : res.body;
      assert.equal(body.toString(), BUNDLE, accept);
    }
  });

  it('revalidates every file whose name survives a deploy', async () => {
    for (const path of ['/', '/index.html', '/?room=ABCDE', '/assets/textures/wave.jpeg']) {
      const res = await fetchRaw(path, 'br');
      assert.equal(res.status, 200, path);
      assert.equal(res.headers['cache-control'], 'no-cache', path);
    }
  });

  it('answers 404 for a hashed name that does not exist instead of the cached-for-good page', async () => {
    const res = await fetchRaw('/assets/index-ZZZZZZZZ.js', 'br');
    assert.equal(res.status, 404);
    assert.notEqual(res.headers['cache-control'], 'public, max-age=31536000, immutable');
  });
});
