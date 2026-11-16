#!/usr/bin/env node
// One-command online hosting: build, start the production server on loopback, publish it through a free
// Cloudflare quick tunnel, print the HTTPS link. Ctrl-C (or any failure) stops everything this script started.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

if (flag('help')) {
  console.log(`Usage: pnpm play:online [--port=N] [--cloudflared=PATH] [--no-build] [--verbose]
  --port=N          local port (default: any free port)
  --cloudflared=P   cloudflared binary (default: CLOUDFLARED_BIN or "cloudflared")
  --no-build        reuse the existing dist/ instead of building first
  --verbose         show cloudflared logs`);
  process.exit(0);
}

const cloudflared = option('cloudflared') ?? process.env.CLOUDFLARED_BIN ?? 'cloudflared';
const verbose = flag('verbose');
const children = new Set();
let shuttingDown = false;

const say = (message) => console.log(message);

function track(child, name) {
  children.add(child);
  child.once('exit', (code, signal) => {
    children.delete(child);
    if (!shuttingDown) {
      console.error(`\n${name[0].toUpperCase()}${name.slice(1)} stopped unexpectedly (${signal ?? `exit ${code}`}).`);
      void shutdown(1);
    }
  });
  child.once('error', (error) => {
    console.error(`\nCould not run ${name}: ${error.message}`);
    void shutdown(1);
  });
  return child;
}

async function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  const pending = [...children].map(
    (child) =>
      new Promise((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) return resolve();
        child.once('exit', resolve);
        child.kill('SIGTERM');
        setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
        }, 3000).unref();
      }),
  );
  await Promise.race([Promise.all(pending), new Promise((resolve) => setTimeout(resolve, 5000))]);
  process.exit(code);
}

process.on('SIGINT', () => {
  say('\nStopping...');
  void shutdown(0);
});
process.on('SIGTERM', () => void shutdown(0));
process.on('uncaughtException', (error) => {
  console.error(error);
  void shutdown(1);
});
process.on('unhandledRejection', (error) => {
  console.error(error);
  void shutdown(1);
});

function fail(message) {
  console.error(message);
  void shutdown(1);
  return new Promise(() => undefined);
}

function runToCompletion(command, commandArgs, name) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
    children.add(child);
    child.once('error', reject);
    child.once('exit', (code) => {
      children.delete(child);
      code === 0 ? resolve() : reject(new Error(`${name} failed (exit ${code}).`));
    });
  });
}

function waitForLine(child, pattern, label, timeoutMs) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => finish(new Error(`${label} did not report in ${timeoutMs / 1000}s.`)), timeoutMs);
    const onData = (chunk) => {
      buffer = (buffer + chunk.toString()).slice(-8192);
      const match = pattern.exec(buffer);
      if (match) finish(null, match);
    };
    const finish = (error, match) => {
      clearTimeout(timer);
      child.stdout?.off('data', onData);
      child.stderr?.off('data', onData);
      error ? reject(error) : resolve(match);
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
  });
}

async function reachable(url, attempts, delayMs) {
  for (let i = 0; i < attempts && !shuttingDown; i += 1) {
    try {
      const res = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(4000) });
      if (res.ok) return true;
    } catch {
      // not reachable yet
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return false;
}

// 1. cloudflared present?
const probe = spawnSync(cloudflared, ['--version'], { encoding: 'utf8' });
if (probe.error || probe.status !== 0) {
  await fail(
    `cloudflared was not found (${cloudflared}).\nInstall it from https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/ ` +
      `(for example "brew install cloudflared"), then run this again. Use --cloudflared=PATH for a custom location.`,
  );
}
for (const name of ['config.yml', 'config.yaml']) {
  if (existsSync(join(homedir(), '.cloudflared', name))) {
    say(`Note: ~/.cloudflared/${name} exists; quick tunnels can fail while it is present. Move it aside if no link appears.`);
  }
}

// 2. build the client
if (!flag('no-build')) {
  say('Building the client...');
  try {
    await runToCompletion('pnpm', ['run', 'build'], 'build');
  } catch (error) {
    await fail(error.message);
  }
} else if (!existsSync(join(root, 'dist', 'index.html'))) {
  await fail('No dist/ found. Run without --no-build first.');
}

// 3. production server on loopback only: the tunnel is the single way in
const server = track(
  spawn(process.execPath, ['--import', 'tsx', 'src/server/index.ts'], {
    cwd: root,
    env: { ...process.env, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: option('port') ?? '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  }),
  'the game server',
);
server.stderr.on('data', (chunk) => process.stderr.write(chunk));
const [, localUrl] = await waitForLine(server, /SUSHI_LISTENING (http:\/\/\S+)/, 'The game server', 60_000).catch((error) => fail(error.message));
say(`Game server listening on ${localUrl} (loopback only).`);
if (!(await reachable(localUrl, 20, 250))) await fail('The game server did not answer /healthz.');

// 4. quick tunnel
say('Opening a Cloudflare quick tunnel...');
const tunnel = track(spawn(cloudflared, ['tunnel', '--url', localUrl, '--no-autoupdate'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] }), 'cloudflared');
if (verbose) {
  tunnel.stdout.on('data', (chunk) => process.stdout.write(chunk));
  tunnel.stderr.on('data', (chunk) => process.stderr.write(chunk));
}
const [publicUrl] = await waitForLine(tunnel, /https:\/\/[a-z0-9-]+\.trycloudflare\.com/, 'cloudflared', 90_000).catch((error) =>
  fail(`${error.message} Run again with --verbose to see cloudflared's output.`),
);

say('Waiting for the link to go live...');
const live = await reachable(publicUrl, 30, 2000);
say('');
say(live ? 'Your table is open. Share this link:' : 'The tunnel is up but not answering yet (DNS can take a minute). Share this link once it loads:');
say(`\n  ${publicUrl}\n`);
say('Open it yourself, set a table, and send friends the table link. Voice chat works because the link is HTTPS.');
say('Keep this terminal open while you play. Ctrl-C closes the table and the tunnel.');
