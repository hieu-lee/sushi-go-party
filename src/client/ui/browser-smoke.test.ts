import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { build as viteBuild } from "vite";
import { createSushiServer, type SushiServer } from "../../server/app";
import { MUSIC_STORAGE_KEY } from "../audio/music";
import { RoomConnection } from "../net/connection";

interface BrowserBinary {
  path: string;
  headlessArg?: string;
}

function findChromium(): BrowserBinary | null {
  if (process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)) {
    return { path: process.env.CHROME_BIN, headlessArg: "--headless=new" };
  }
  for (const cache of [join(homedir(), ".cache", "ms-playwright"), join(homedir(), "Library", "Caches", "ms-playwright")]) {
    if (!existsSync(cache)) continue;
    const entries = readdirSync(cache).sort().reverse();
    for (const dir of entries.filter((d) => d.startsWith("chromium_headless_shell-"))) {
      for (const sub of [
        "chrome-headless-shell-linux-arm64",
        "chrome-headless-shell-linux64",
        "chrome-headless-shell-linux",
        "chrome-headless-shell-mac-arm64",
        "chrome-headless-shell-mac-x64",
      ]) {
        const bin = join(cache, dir, sub, "chrome-headless-shell");
        if (existsSync(bin)) return { path: bin };
      }
    }
    for (const dir of entries.filter((d) => d.startsWith("chromium-"))) {
      for (const rel of [
        join("chrome-linux-arm64", "chrome"),
        join("chrome-linux64", "chrome"),
        join("chrome-linux", "chrome"),
        join("chrome-mac-arm64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
        join("chrome-mac-x64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
      ]) {
        const bin = join(cache, dir, rel);
        if (existsSync(bin)) return { path: bin, headlessArg: "--headless=new" };
      }
    }
  }
  for (const p of [
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ]) {
    if (existsSync(p)) return { path: p, headlessArg: "--headless=new" };
  }
  return null;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close();
        reject(new Error("Could not allocate ephemeral port"));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

const CHROMIUM = findChromium();
// Compiling the first frame with software WebGL can block a CDP evaluation on a cold shader cache.
const CDP_TIMEOUT_MS = 120_000;

interface CdpSession {
  send: (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  evalJs: <T>(expression: string) => Promise<T>;
  errors: string[];
  close: () => Promise<void>;
}

async function openBrowserPage(
  pageUrl: string,
  opts: { webgl: boolean; windowSize: string; ignoreWebglErrors?: boolean },
): Promise<CdpSession> {
  const cdpPort = await freePort();
  // Isolated profile directory so stock Chrome 136+ honours --remote-debugging-port and runs leave no state behind.
  const profileDir = mkdtempSync(join(tmpdir(), "sushi-chrome-"));
  const args = [
    ...(CHROMIUM!.headlessArg ? [CHROMIUM!.headlessArg] : []),
    "--no-sandbox",
    `--user-data-dir=${profileDir}`,
    ...(opts.webgl
      ? ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
      : ["--disable-gpu", "--disable-webgl"]),
    `--remote-debugging-port=${cdpPort}`,
    `--window-size=${opts.windowSize}`,
    pageUrl,
  ];
  const chrome: ChildProcess = spawn(CHROMIUM!.path, args, { stdio: ["ignore", "pipe", "pipe"] });
  let launchError: Error | null = null;
  chrome.once("error", (err) => {
    launchError = err;
  });
  let ws: WebSocket | null = null;

  const stopChrome = async (): Promise<void> => {
    if (ws) {
      ws.onclose = null;
      ws.onerror = null;
      ws.close();
      ws = null;
    }
    chrome.removeAllListeners("exit");
    chrome.removeAllListeners("error");
    if (chrome.exitCode === null && chrome.pid !== undefined) {
      chrome.kill("SIGTERM");
      const exited = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), 2000);
        chrome.once("exit", () => {
          clearTimeout(timer);
          resolve(true);
        });
      });
      if (!exited && chrome.exitCode === null) {
        chrome.kill("SIGKILL");
        await new Promise<void>((resolve) => {
          chrome.once("exit", () => resolve());
          setTimeout(resolve, 1000);
        });
      }
    }
    rmSync(profileDir, { recursive: true, force: true });
  };

  try {
    let pageTarget: { webSocketDebuggerUrl: string; type: string } | undefined;
    for (let i = 0; i < 60; i++) {
      if (launchError) throw launchError;
      if (chrome.exitCode !== null) throw new Error(`Chromium exited early with code ${chrome.exitCode}`);
      try {
        const list = (await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()) as {
          webSocketDebuggerUrl: string;
          type: string;
        }[];
        pageTarget = list.find((t) => t.type === "page");
        if (pageTarget) break;
      } catch {
        // Waiting for DevTools endpoint.
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(pageTarget, "Headless Chromium DevTools page target did not start");

    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise<void>((res, rej) => {
      const timer = setTimeout(() => rej(new Error("CDP WebSocket connect timed out")), CDP_TIMEOUT_MS);
      ws!.onopen = () => {
        clearTimeout(timer);
        res();
      };
      ws!.onerror = () => {
        clearTimeout(timer);
        rej(new Error("CDP WebSocket connection error"));
      };
    });

    let nextId = 0;
    const pending = new Map<
      number,
      { res: (v: unknown) => void; rej: (e: Error) => void; timer: ReturnType<typeof setTimeout> }
    >();
    const rejectAll = (reason: string): void => {
      for (const [mid, entry] of pending) {
        clearTimeout(entry.timer);
        entry.rej(new Error(reason));
        pending.delete(mid);
      }
    };
    ws.onclose = () => rejectAll("CDP WebSocket closed unexpectedly");
    ws.onerror = () => rejectAll("CDP WebSocket errored unexpectedly");
    chrome.once("exit", (code) => rejectAll(`Chromium exited unexpectedly (code ${code ?? "null"})`));

    const errors: string[] = [];
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data)) as {
        id?: number;
        result?: unknown;
        error?: { message: string };
        method?: string;
        params?: Record<string, unknown>;
      };
      if (msg.id && pending.has(msg.id)) {
        const entry = pending.get(msg.id)!;
        clearTimeout(entry.timer);
        pending.delete(msg.id);
        if (msg.error) entry.rej(new Error(msg.error.message));
        else entry.res(msg.result);
      } else if (msg.method === "Runtime.exceptionThrown") {
        errors.push(`Exception: ${JSON.stringify(msg.params)}`);
      } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
        const argsList = (msg.params.args as { value?: unknown; description?: string }[] | undefined) ?? [];
        const text = argsList.map((a) => String(a.value ?? a.description ?? "")).join(" ");
        if (opts.ignoreWebglErrors && (text.includes("3D scene unavailable") || text.includes("WebGL"))) return;
        errors.push(`Console error: ${text}`);
      }
    };

    const send = (method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> =>
      new Promise((res, rej) => {
        const mid = ++nextId;
        const timer = setTimeout(() => {
          pending.delete(mid);
          rej(new Error(`CDP request ${method} timed out after ${CDP_TIMEOUT_MS}ms`));
        }, CDP_TIMEOUT_MS);
        pending.set(mid, { res: res as (v: unknown) => void, rej, timer });
        ws!.send(JSON.stringify({ id: mid, method, params }));
      });

    const evalJs = async <T>(expression: string): Promise<T> => {
      const r = (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })) as {
        exceptionDetails?: { text: string; exception?: { description?: string } };
        result: { value: T };
      };
      if (r.exceptionDetails) {
        throw new Error(`${r.exceptionDetails.text} ${r.exceptionDetails.exception?.description ?? ""}`);
      }
      return r.result.value;
    };

    await send("Runtime.enable");
    return { send, evalJs, errors, close: stopChrome };
  } catch (error) {
    await stopChrome();
    throw error;
  }
}

describe("browser UI and WebGL integration", { skip: !CHROMIUM ? "Chromium binary unavailable" : false }, () => {
  let tmpRoot = "";
  let server: SushiServer;
  let url = "";

  before(async () => {
    // Build a fresh production bundle into a temp directory so this test always exercises current source AND
    // verifies the production manualChunks (vendor-three, vendor-net, scene-food, scene-restaurant) load cleanly.
    tmpRoot = mkdtempSync(join(tmpdir(), "sushi-dist-"));
    await viteBuild({
      configFile: join(process.cwd(), "vite.config.ts"),
      build: { outDir: join(tmpRoot, "dist"), emptyOutDir: true },
      logLevel: "silent",
    });
    server = createSushiServer({ mode: "production", root: tmpRoot });
    url = (await server.listen(0, "127.0.0.1")).url;
  });

  after(async () => {
    await server?.close();
    if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("loads the production bundle chunks, initializes WebGL SushiScene, and draws its first frame to the default framebuffer", async () => {
    const page = await openBrowserPage("about:blank", { webgl: true, windowSize: "320,240" });
    try {
      await page.send("Page.enable");
      // Reduced motion lets the scene finish initial compilation, draw its first frame, and stop continuous idle rAFs.
      await page.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "reduce" }],
      });
      // Track draw calls bound directly to the visible canvas (default framebuffer === null) on the very first rAF
      // callback after the WebGL context is created, proving compilation finished and the scene rendered to screen
      // (avoiding gl.readPixels, which stalls on ARM64 SwiftShader MSAA default framebuffers).
      await page.send("Page.addScriptToEvaluateOnNewDocument", {
        source: `(() => {
          let glCtx = null;
          let boundFb = null;
          let canvasDraws = 0;
          window.__loadingValues = [];
          new MutationObserver(() => {
            const bar = document.getElementById('loading-progress');
            if (bar) window.__loadingValues.push(bar.value);
          }).observe(document, { subtree: true, attributes: true, attributeFilter: ['value'] });
          window.__firstFrame = null;
          window.__emoteSpritesDrawn = 0;
          window.__contextLost = false;
          const origGetCtx = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function(...args) {
            const ctx = origGetCtx.apply(this, args);
            if (ctx && (args[0] === 'webgl2' || args[0] === 'webgl')) {
              glCtx = ctx;
              let activeUnit = 0;
              let currentProgram = null;
              const unitTex = new Map();
              const mapProgs = new Set();
              const mapLocToProg = new Map();
              const progMapUnit = new Map();
              const emoteTexIds = new Set();
              const drawnEmoteTexIds = new Set();
              const origUse = ctx.useProgram.bind(ctx);
              ctx.useProgram = (p) => {
                currentProgram = p;
                return origUse(p);
              };
              const origGetLoc = ctx.getUniformLocation.bind(ctx);
              ctx.getUniformLocation = (p, name) => {
                const loc = origGetLoc(p, name);
                if (loc && name === 'map') {
                  mapProgs.add(p);
                  mapLocToProg.set(loc, p);
                }
                return loc;
              };
              const origUniform1i = ctx.uniform1i.bind(ctx);
              ctx.uniform1i = (loc, v) => {
                const p = mapLocToProg.get(loc);
                if (p) progMapUnit.set(p, v);
                return origUniform1i(loc, v);
              };
              const origActive = ctx.activeTexture.bind(ctx);
              ctx.activeTexture = (u) => {
                activeUnit = u - ctx.TEXTURE0;
                return origActive(u);
              };
              const origBindTex = ctx.bindTexture.bind(ctx);
              ctx.bindTexture = (target, tex) => {
                if (target === ctx.TEXTURE_2D) unitTex.set(activeUnit, tex);
                return origBindTex(target, tex);
              };
              const trackUpload = (a) => {
                const src = a[a.length - 1];
                const tex = unitTex.get(activeUnit);
                if (src instanceof HTMLCanvasElement && src.width === 320 && src.height === 360 && src.dataset.stickerLoaded && tex) {
                  emoteTexIds.add(tex);
                }
              };
              for (const fn of ['texImage2D', 'texSubImage2D']) {
                if (typeof ctx[fn] !== 'function') continue;
                const orig = ctx[fn].bind(ctx);
                ctx[fn] = (...a) => {
                  trackUpload(a);
                  return orig(...a);
                };
              }
              const origBind = ctx.bindFramebuffer.bind(ctx);
              ctx.bindFramebuffer = (target, fb) => {
                if (target === ctx.FRAMEBUFFER || target === ctx.DRAW_FRAMEBUFFER) boundFb = fb;
                return origBind(target, fb);
              };
              for (const fn of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
                if (typeof ctx[fn] !== 'function') continue;
                const orig = ctx[fn].bind(ctx);
                ctx[fn] = (...a) => {
                  const res = orig(...a);
                  if (boundFb === null) {
                    canvasDraws += 1;
                    if (currentProgram && mapProgs.has(currentProgram)) {
                      const mapUnit = progMapUnit.get(currentProgram) ?? 0;
                      const sampled = unitTex.get(mapUnit);
                      if (sampled && emoteTexIds.has(sampled)) {
                        drawnEmoteTexIds.add(sampled);
                        window.__emoteSpritesDrawn = drawnEmoteTexIds.size;
                      }
                    }
                  }
                  return res;
                };
              }
            }
            return ctx;
          };
          const origRaf = window.requestAnimationFrame.bind(window);
          window.requestAnimationFrame = (cb) => origRaf((ts) => {
            canvasDraws = 0;
            cb(ts);
            if (glCtx) {
              window.__contextLost = glCtx.isContextLost();
              if (!window.__firstFrame) {
                window.__firstFrame = {
                  canvasDraws,
                  glError: glCtx.getError(),
                  contextLost: window.__contextLost,
                  width: glCtx.drawingBufferWidth,
                  height: glCtx.drawingBufferHeight,
                };
              }
            }
          });
        })();`,
      });
      await page.send("Page.navigate", { url: `${url}/` });

      let state: {
        hasCanvas: boolean;
        hasDot: boolean;
        hasMenu: boolean;
        frame: {
          canvasDraws: number;
          glError: number;
          contextLost: boolean;
          width: number;
          height: number;
        } | null;
      } = { hasCanvas: false, hasDot: false, hasMenu: false, frame: null };
      for (let i = 0; i < 60; i++) {
        state = await page.evalJs<typeof state>(`({
          hasCanvas: !!document.querySelector('#stage canvas'),
          hasDot: !!document.querySelector('#stage .look-dot'),
          hasMenu: !!document.querySelector('[data-action="open-menu"]'),
          frame: window.__firstFrame,
        })`);
        if (state.hasCanvas && state.hasDot && state.hasMenu && state.frame) break;
        await new Promise((r) => setTimeout(r, 150));
      }
      assert.equal(state.hasCanvas, true, "WebGL canvas must mount inside #stage");
      assert.equal(state.hasDot, true, "ScenePointer reticle dot must mount");
      assert.equal(state.hasMenu, true, "Landing UI must mount");
      assert.ok(state.frame, "SushiScene must complete shader compilation and draw its first WebGL frame");
      assert.ok(state.frame.width > 0 && state.frame.height > 0, "WebGL drawing buffer must be sized");
      assert.ok(state.frame.canvasDraws >= 50, `Expected >=50 default-framebuffer draw calls on first frame, got ${state.frame.canvasDraws}`);
      assert.equal(state.frame.glError, 0, `Expected GL_NO_ERROR (0), got ${state.frame.glError}`);
      assert.equal(state.frame.contextLost, false, "WebGL context must not be lost");

      const values = await page.evalJs<number[]>(`window.__loadingValues`);
      assert.ok(values.some((n) => n > 0 && n < 100), "loading reports real preparation milestones");
      assert.equal(values.at(-1), 100);
      assert.deepEqual(values, [...values].sort((a, b) => a - b));
      assert.ok(await page.evalJs<boolean>(`!document.querySelector('#loading:not(.done)')`));

      // Verify wheel sticker PNGs are NOT eagerly fetched on landing, then verify live 3D WebGL match emotes:
      // self-emote + relayed peer emote render in-world with 0 WebGL errors and 0 top-left 2D HUD cards.
      const landingImgs = await page.evalJs<number>(`document.querySelectorAll('.emote-slot img[src]').length`);
      assert.equal(landingImgs, 0, "Emote wheel stickers must not download eagerly on the landing page");

      const storage = () => ({ getItem: () => null, setItem: () => {}, removeItem: () => {} });
      const bob = new RoomConnection({ url, storage: storage() });
      const bobEmotes: string[] = [];
      bob.onEmote((_from, emote) => bobEmotes.push(emote));
      try {
        const created = await bob.create("Bob", "miso");
        await page.evalJs(`(() => {
          const name = document.querySelector('#player-name');
          name.value = 'Alice';
          name.dispatchEvent(new Event('input', { bubbles: true }));
          const code = document.querySelector('#room-code');
          code.value = ${JSON.stringify(created.code)};
          code.dispatchEvent(new Event('input', { bubbles: true }));
          document.querySelector('[data-action="join"]').click();
        })()`);
        for (let i = 0; i < 40; i++) {
          if ((bob.state.view?.players.length ?? 0) >= 2) break;
          await new Promise((r) => setTimeout(r, 100));
        }
        await bob.start();
        await page.evalJs(`(async () => {
          for (let i = 0; i < 50; i++) {
            if (document.querySelector('.game-screen')) return;
            await new Promise((r) => setTimeout(r, 100));
          }
          throw new Error('WebGL match did not enter game-screen');
        })()`);
        // Fire both local self-emote (Ctrl+2) and peer emote (Bob -> laugh) while 3D WebGL scene is active.
        await page.evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', code: 'Digit2', ctrlKey: true, bubbles: true, cancelable: true }))`);
        bob.sendEmote("laugh");
        for (let i = 0; i < 20 && bobEmotes.length < 1; i++) await new Promise((r) => setTimeout(r, 50));
        // Wait for BOTH decoded 3D emote sprites (Alice's self-emote + Bob's avatar emote) to sample on the default framebuffer
        // and all 5 prefetched wheel sticker PNGs to finish decoding.
        for (let i = 0; i < 40; i++) {
          const done = await page.evalJs<boolean>(
            `window.__emoteSpritesDrawn >= 2 && [...document.querySelectorAll('.emote-slot img')].filter((img) => img.complete && img.naturalWidth > 0).length === 5`,
          );
          if (done) break;
          await new Promise((r) => setTimeout(r, 100));
        }

        const webglEmoteState = await page.evalJs<{
          cardsIn3dMatch: number;
          emoteSpritesDrawn: number;
          contextLost: boolean;
          wheelImgsDecoded: number;
        }>(`(() => ({
          cardsIn3dMatch: document.querySelectorAll('.emote-card').length,
          emoteSpritesDrawn: window.__emoteSpritesDrawn,
          contextLost: window.__contextLost,
          wheelImgsDecoded: [...document.querySelectorAll('.emote-slot img')].filter((img) => img.complete && img.naturalWidth > 0).length,
        }))()`);
        assert.deepEqual(bobEmotes, ["rage"], "Bob must receive Alice's relayed emote in a WebGL match");
        assert.equal(webglEmoteState.cardsIn3dMatch, 0, "3D WebGL match must not render top-left 2D HUD cards");
        assert.equal(
          webglEmoteState.emoteSpritesDrawn,
          2,
          `Expected 2 distinct decoded 3D emote sprites sampled by map uniform on default framebuffer (self rage + peer laugh), got ${webglEmoteState.emoteSpritesDrawn}`,
        );
        assert.equal(webglEmoteState.contextLost, false, "WebGL context must not be lost after rendering 3D emotes");
        assert.equal(webglEmoteState.wheelImgsDecoded, 5, "All 5 prefetched wheel sticker PNGs must decode cleanly once seated");
      } finally {
        bob.dispose();
      }
      assert.deepEqual(page.errors, []);
    } finally {
      await page.close();
    }
  });

  it("runs the desktop high-quality PostChain with GTAO, Bloom, and RGBA8 FXAA without WebGL errors", async () => {
    // 840x540 clears pickQuality()'s 820px desktop threshold so the high-quality PostChain (GTAO + Bloom + Output)
    // runs. Returning [0] from getInternalformatParameter(..., SAMPLES) forces PostChain's FXAA path (RGBA8 spare
    // target + OutputShader encodeSharp=1 + sharpAwareFxaa() final pass to canvas).
    const page = await openBrowserPage("about:blank", { webgl: true, windowSize: "840,540" });
    try {
      await page.send("Page.enable");
      // Set both viewport and virtual screen dimensions explicitly so stock --headless=new Chrome (whose default
      // virtual screen is 800px wide) clears pickQuality()'s 820px desktop threshold consistently.
      await page.send("Emulation.setDeviceMetricsOverride", {
        width: 840,
        height: 540,
        screenWidth: 840,
        screenHeight: 540,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await page.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "reduce" }],
      });
      await page.send("Page.addScriptToEvaluateOnNewDocument", {
        source: `(() => {
          let glCtx = null;
          let boundFb = null;
          let activeUnit = 0;
          const unitTex = new Map();
          const texIsRgba8 = new Map();
          const fbColorTex = new Map();
          const shaderKind = new Map();
          const programKind = new Map();
          const encodeSharpLocs = new Set();
          const samplerLocInfo = new Map();
          const samplerUnits = new Map();
          let currentProgram = null;
          let canvasDraws = 0;
          let offscreenDraws = 0;
          let gtaoOutputTex = null;
          let pdSampledGtao = false;
          let pdOutputTex = null;
          let bloomCompositeTex = null;
          let outputSampledPdOnTAO = false;
          let outputSampledBloomOnTBloom = false;
          let outputSpareTex = null;
          let canvasProgramWasFxaa = false;
          let fxaaSampledOutputSpare = false;
          let encodeSharpSetToOne = false;
          // Expire the startup watchdog before the first draw to exercise late GPU recovery.
          window.__postFrame = null;
          const timeout = window.setTimeout.bind(window);
          window.setTimeout = (fn, ms, ...args) => {
            if (ms !== 15000 || !document.querySelector('#app[inert]')) return timeout(fn, ms, ...args);
            return timeout(() => {
              fn(...args);
              window.__fallback = !document.querySelector('#app[inert], [data-action="photo-mode"]')
                && !!document.querySelector('#entry-form')
                && getComputedStyle(document.querySelector('#stage canvas')).visibility === 'hidden';
            }, 0);
          };
          const origGetCtx = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function(...args) {
            const ctx = origGetCtx.apply(this, args);
            if (ctx && (args[0] === 'webgl2' || args[0] === 'webgl')) {
              glCtx = ctx;
              // Exercise the desktop pipeline even on the test runner's software adapter.
              const extension = ctx.getExtension.bind(ctx);
              ctx.getExtension = (name) => name === 'WEBGL_debug_renderer_info' ? null : extension(name);
              if (typeof ctx.getInternalformatParameter === 'function') {
                const origIfp = ctx.getInternalformatParameter.bind(ctx);
                ctx.getInternalformatParameter = (target, fmt, pname) =>
                  pname === ctx.SAMPLES ? new Int32Array([0]) : origIfp(target, fmt, pname);
              }
              const origShaderSource = ctx.shaderSource.bind(ctx);
              ctx.shaderSource = (shader, src) => {
                if (typeof src === 'string') {
                  if (src.includes('sharp.a >= 0.999')) shaderKind.set(shader, 'fxaa');
                  else if (src.includes('uniform float encodeSharp') && src.includes('clamp(color.a - 1.0, 0.0, 1.0)')) shaderKind.set(shader, 'output');
                  else if (src.includes('uniform float distanceExponent')) shaderKind.set(shader, 'gtao');
                  else if (src.includes('uniform float lumaPhi')) shaderKind.set(shader, 'pd');
                  else if (src.includes('uniform float bloomStrength')) shaderKind.set(shader, 'bloomComposite');
                }
                return origShaderSource(shader, src);
              };
              const origAttach = ctx.attachShader.bind(ctx);
              ctx.attachShader = (program, shader) => {
                const kind = shaderKind.get(shader);
                if (kind) programKind.set(program, kind);
                return origAttach(program, shader);
              };
              const origGetUniformLoc = ctx.getUniformLocation.bind(ctx);
              ctx.getUniformLocation = (program, name) => {
                const loc = origGetUniformLoc(program, name);
                if (loc) {
                  if (name === 'encodeSharp') encodeSharpLocs.add(loc);
                  else if (name === 'tAO' || name === 'tBloom' || name === 'tDiffuse') {
                    samplerLocInfo.set(loc, { program, name });
                  }
                }
                return loc;
              };
              const origUniform1f = ctx.uniform1f.bind(ctx);
              ctx.uniform1f = (loc, val) => {
                if (encodeSharpLocs.has(loc) && val === 1) encodeSharpSetToOne = true;
                return origUniform1f(loc, val);
              };
              const origUniform1i = ctx.uniform1i.bind(ctx);
              ctx.uniform1i = (loc, val) => {
                const info = samplerLocInfo.get(loc);
                if (info) {
                  let map = samplerUnits.get(info.program);
                  if (!map) { map = new Map(); samplerUnits.set(info.program, map); }
                  map.set(info.name, val);
                }
                return origUniform1i(loc, val);
              };
              const origUseProgram = ctx.useProgram.bind(ctx);
              ctx.useProgram = (program) => {
                currentProgram = program;
                return origUseProgram(program);
              };
              const origActiveTex = ctx.activeTexture.bind(ctx);
              ctx.activeTexture = (unit) => {
                activeUnit = unit - ctx.TEXTURE0;
                return origActiveTex(unit);
              };
              const origBindTex = ctx.bindTexture.bind(ctx);
              ctx.bindTexture = (target, tex) => {
                if (target === ctx.TEXTURE_2D) unitTex.set(activeUnit, tex);
                return origBindTex(target, tex);
              };
              const origTexImage2D = ctx.texImage2D.bind(ctx);
              ctx.texImage2D = (...a) => {
                const tex = unitTex.get(activeUnit);
                if (tex && a.length >= 8) {
                  const internalFormat = a[2];
                  const format = a[6];
                  const type = a[7];
                  texIsRgba8.set(
                    tex,
                    (internalFormat === ctx.RGBA || internalFormat === ctx.RGBA8) &&
                      format === ctx.RGBA &&
                      type === ctx.UNSIGNED_BYTE,
                  );
                }
                return origTexImage2D(...a);
              };
              if (typeof ctx.texStorage2D === 'function') {
                const origTexStorage2D = ctx.texStorage2D.bind(ctx);
                ctx.texStorage2D = (target, levels, internalformat, w, h) => {
                  const tex = unitTex.get(activeUnit);
                  if (tex) texIsRgba8.set(tex, internalformat === ctx.RGBA8);
                  return origTexStorage2D(target, levels, internalformat, w, h);
                };
              }
              const origBind = ctx.bindFramebuffer.bind(ctx);
              ctx.bindFramebuffer = (target, fb) => {
                if (target === ctx.FRAMEBUFFER || target === ctx.DRAW_FRAMEBUFFER) boundFb = fb;
                return origBind(target, fb);
              };
              const origFbTex2D = ctx.framebufferTexture2D.bind(ctx);
              ctx.framebufferTexture2D = (target, attachment, texTarget, tex, level) => {
                if (boundFb && attachment === ctx.COLOR_ATTACHMENT0) fbColorTex.set(boundFb, tex);
                return origFbTex2D(target, attachment, texTarget, tex, level);
              };
              const boundSamplerTex = (program, name) => {
                const unit = samplerUnits.get(program)?.get(name);
                return unit === undefined ? null : (unitTex.get(unit) ?? null);
              };
              for (const fn of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
                if (typeof ctx[fn] !== 'function') continue;
                const orig = ctx[fn].bind(ctx);
                ctx[fn] = (...a) => {
                  const kind = programKind.get(currentProgram);
                  if (boundFb === null) {
                    canvasDraws += 1;
                    if (kind === 'fxaa') {
                      canvasProgramWasFxaa = true;
                      const inputTex = boundSamplerTex(currentProgram, 'tDiffuse');
                      if (outputSpareTex && inputTex === outputSpareTex && texIsRgba8.get(inputTex) === true) {
                        fxaaSampledOutputSpare = true;
                      }
                    }
                  } else {
                    offscreenDraws += 1;
                    const outTex = fbColorTex.get(boundFb) ?? null;
                    const isRgba8 = outTex !== null && texIsRgba8.get(outTex) === true;
                    if (kind === 'gtao' && isRgba8) gtaoOutputTex = outTex;
                    if (kind === 'pd' && isRgba8) {
                      pdOutputTex = outTex;
                      if (gtaoOutputTex && boundSamplerTex(currentProgram, 'tDiffuse') === gtaoOutputTex) {
                        pdSampledGtao = true;
                      }
                    }
                    if (kind === 'bloomComposite' && outTex) bloomCompositeTex = outTex;
                    if (kind === 'output' && isRgba8) {
                      outputSpareTex = outTex;
                      if (pdOutputTex && boundSamplerTex(currentProgram, 'tAO') === pdOutputTex) {
                        outputSampledPdOnTAO = true;
                      }
                      if (bloomCompositeTex && boundSamplerTex(currentProgram, 'tBloom') === bloomCompositeTex) {
                        outputSampledBloomOnTBloom = true;
                      }
                    }
                  }
                  return orig(...a);
                };
              }
            }
            return ctx;
          };
          const origRaf = window.requestAnimationFrame.bind(window);
          window.requestAnimationFrame = (cb) => origRaf((ts) => {
            canvasDraws = 0;
            offscreenDraws = 0;
            gtaoOutputTex = null;
            pdSampledGtao = false;
            pdOutputTex = null;
            bloomCompositeTex = null;
            outputSampledPdOnTAO = false;
            outputSampledBloomOnTBloom = false;
            outputSpareTex = null;
            canvasProgramWasFxaa = false;
            fxaaSampledOutputSpare = false;
            encodeSharpSetToOne = false;
            cb(ts);
            if (!window.__postFrame && glCtx && canvasDraws > 0) {
              window.__postFrame = {
                canvasDraws,
                offscreenDraws,
                gtaoDrewToRgba8: gtaoOutputTex !== null,
                pdSampledGtao,
                pdDrewToRgba8: pdOutputTex !== null,
                bloomCompositeRan: bloomCompositeTex !== null,
                outputDrewToRgba8: outputSpareTex !== null,
                outputSampledPdOnTAO,
                outputSampledBloomOnTBloom,
                canvasProgramWasFxaa,
                fxaaSampledOutputSpare,
                encodeSharpSetToOne,
                glError: glCtx.getError(),
                contextLost: glCtx.isContextLost(),
              };
            }
          });
        })();`,
      });
      await page.send("Page.navigate", { url: `${url}/` });

      let postFrame: {
        canvasDraws: number;
        offscreenDraws: number;
        gtaoDrewToRgba8: boolean;
        pdSampledGtao: boolean;
        pdDrewToRgba8: boolean;
        bloomCompositeRan: boolean;
        outputDrewToRgba8: boolean;
        outputSampledPdOnTAO: boolean;
        outputSampledBloomOnTBloom: boolean;
        canvasProgramWasFxaa: boolean;
        fxaaSampledOutputSpare: boolean;
        encodeSharpSetToOne: boolean;
        glError: number;
        contextLost: boolean;
      } | null = null;
      for (let i = 0; i < 80; i++) {
        postFrame = await page.evalJs(`window.__postFrame`);
        if (postFrame) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      assert.ok(postFrame, "high-quality PostChain must draw its first frame");
      assert.equal(postFrame.canvasDraws, 1, "FXAA final pass must draw once to the default framebuffer");
      assert.ok(postFrame.offscreenDraws > 50, "scene, shadow, GTAO, bloom, and output passes must draw offscreen");
      assert.equal(postFrame.gtaoDrewToRgba8, true, "GTAO pass must draw into an RGBA8 UNSIGNED_BYTE target");
      assert.equal(postFrame.pdSampledGtao, true, "Poisson denoise tDiffuse must sample GTAO's RGBA8 output");
      assert.equal(postFrame.pdDrewToRgba8, true, "GTAO Poisson denoise pass must draw into an RGBA8 UNSIGNED_BYTE target");
      assert.equal(postFrame.bloomCompositeRan, true, "Bloom composite pass must draw its offscreen target");
      assert.equal(postFrame.outputDrewToRgba8, true, "OutputShader must draw into the RGBA8 spare target under FXAA");
      assert.equal(postFrame.outputSampledPdOnTAO, true, "OutputShader tAO sampler must read the denoised GTAO target");
      assert.equal(postFrame.outputSampledBloomOnTBloom, true, "OutputShader tBloom sampler must read the bloom composite target");
      assert.equal(postFrame.canvasProgramWasFxaa, true, "final canvas draw must execute the sharpAwareFxaa program");
      assert.equal(postFrame.fxaaSampledOutputSpare, true, "FXAA tDiffuse sampler must read OutputShader's RGBA8 spare target");
      assert.equal(postFrame.encodeSharpSetToOne, true, "OutputShader must set encodeSharp = 1 when feeding FXAA");
      assert.equal(postFrame.glError, 0, "PostChain FXAA + GTAO frame must produce no WebGL errors");
      assert.equal(postFrame.contextLost, false, "WebGL context must not be lost");

      assert.equal(await page.evalJs('window.__fallback'), true, "stalled WebGL leaves the landing UI usable without photo mode");
      assert.ok(await page.evalJs(`!!document.querySelector('[data-action="photo-mode"]')
        && getComputedStyle(document.querySelector('#stage canvas')).visibility === 'visible'`), "late first draw restores the canvas and photo mode");

      // All five actions visible, including the camera, at Windows laptop and mobile sizes.
      for (const [width, height] of [[1280, 585], [1024, 768], [701, 360], [568, 320], [390, 844], [320, 568]]) {
        await page.send("Emulation.setDeviceMetricsOverride", {
          width, height, screenWidth: width, screenHeight: height, deviceScaleFactor: 1, mobile: false,
        });
        const clear = await page.evalJs<boolean>(`(() => {
          const bounds = (s) => document.querySelector(s).getBoundingClientRect();
          const panel = bounds('#entry-form'), rail = bounds('.top-actions'), brand = bounds('.brand');
          return panel.top >= rail.bottom + 8 && panel.bottom <= innerHeight &&
            rail.right <= innerWidth && rail.left >= brand.right;
        })()`);
        assert.ok(clear, `landing controls fit at ${width}x${height}`);
      }
      assert.deepEqual(page.errors, []);
    } finally {
      await page.close();
    }
  });

  it("preserves keyboard focus, Shift-blocked state, music toggle persistence/sync across renders, peer DOM identity, and lobby focus recovery", async () => {
    const page = await openBrowserPage(`${url}/`, { webgl: false, windowSize: "1280,800", ignoreWebglErrors: true });
    let bob: RoomConnection | null = null;
    try {
      for (let i = 0; i < 40; i++) {
        if (await page.evalJs<boolean>(`!!document.querySelector('[data-action="open-menu"]')`)) break;
        await new Promise((r) => setTimeout(r, 100));
      }

      // 1. Open paper menu from focused button, close via Escape -> focus returns to opener and Shift stays blocked.
      await page.evalJs(`(() => {
        const btn = document.querySelector('[data-action="open-menu"]');
        btn.focus();
        btn.click();
      })()`);
      await new Promise((r) => setTimeout(r, 100));
      const opened = await page.evalJs<{ dialog: boolean; inside: boolean; blocked: boolean }>(`({
        dialog: !!document.querySelector('.paper-menu[role="dialog"]'),
        inside: !!document.activeElement?.closest('.paper-menu'),
        blocked: document.querySelector('#ui')?.hasAttribute('data-shift-blocked') ?? false,
      })`);
      assert.deepEqual(opened, { dialog: true, inside: true, blocked: true });

      await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
      await new Promise((r) => setTimeout(r, 450));
      const closed = await page.evalJs<{ gone: boolean; opener: string | null; blocked: boolean }>(`({
        gone: !document.querySelector('.paper-menu[role="dialog"]'),
        opener: document.activeElement?.getAttribute('data-action') ?? null,
        blocked: document.querySelector('#ui')?.hasAttribute('data-shift-blocked') ?? false,
      })`);
      assert.deepEqual(closed, { gone: true, opener: "open-menu", blocked: true });

      // 2. Real music toggle click persists choice to localStorage, cross-tab StorageEvent syncs back in place,
      //    and a subsequent unrelated render keeps the rekeyed header node and focus intact.
      const musicSync = await page.evalJs<{
        storedAfterClick: string | null;
        pressedAfterClick: string | null;
        sameNodeOnStorage: boolean;
        keptFocusOnStorage: boolean;
        pressedAfterStorage: string | null;
        svgChangedOnStorage: boolean;
        sameNodeAfterNextRender: boolean;
        keptFocusAfterNextRender: boolean;
      }>(`(() => {
        const key = ${JSON.stringify(MUSIC_STORAGE_KEY)};
        const btn = document.querySelector('[data-action="toggle-music"]');
        btn.focus();
        btn.click();
        const storedAfterClick = localStorage.getItem(key);
        const btnAfterClick = document.querySelector('[data-action="toggle-music"]');
        const pressedAfterClick = btnAfterClick.getAttribute('aria-pressed');
        const htmlAfterClick = btnAfterClick.innerHTML;
        btnAfterClick.focus();
        localStorage.setItem(key, '0');
        window.dispatchEvent(new StorageEvent('storage', { key }));
        const sameNodeOnStorage = document.querySelector('[data-action="toggle-music"]') === btnAfterClick;
        const keptFocusOnStorage = document.activeElement === btnAfterClick;
        const pressedAfterStorage = btnAfterClick.getAttribute('aria-pressed');
        const svgChangedOnStorage = btnAfterClick.innerHTML !== htmlAfterClick;
        // main.ts listens for fullscreenchange on document and calls render(); a stale patcher cache would reparse
        // the header region and replace btnAfterClick.
        document.dispatchEvent(new Event('fullscreenchange'));
        return {
          storedAfterClick,
          pressedAfterClick,
          sameNodeOnStorage,
          keptFocusOnStorage,
          pressedAfterStorage,
          svgChangedOnStorage,
          sameNodeAfterNextRender: document.querySelector('[data-action="toggle-music"]') === btnAfterClick,
          keptFocusAfterNextRender: document.activeElement === btnAfterClick,
        };
      })()`);
      assert.equal(musicSync.storedAfterClick, "1");
      assert.equal(musicSync.pressedAfterClick, "false");
      assert.equal(musicSync.sameNodeOnStorage, true);
      assert.equal(musicSync.keptFocusOnStorage, true);
      assert.equal(musicSync.pressedAfterStorage, "true");
      assert.equal(musicSync.svgChangedOnStorage, true);
      assert.equal(musicSync.sameNodeAfterNextRender, true, "rekeyed header node must survive the next render");
      assert.equal(musicSync.keptFocusAfterNextRender, true, "focus on music button must survive the next render");

      // A late first draw rerenders even if the player has already started entering a code.
      await page.send("Emulation.setDeviceMetricsOverride", { width: 800, height: 320, deviceScaleFactor: 1, mobile: false });
      const keptCode = await page.evalJs<boolean>(`(() => {
        const field = document.querySelector('#room-code');
        field.focus();
        field.value = 'AB';
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.form.scrollTop = field.form.scrollHeight;
        document.dispatchEvent(new Event('fullscreenchange'));
        const current = document.querySelector('#room-code');
        const panel = current.form.getBoundingClientRect();
        const rect = current.getBoundingClientRect();
        return current.value === 'AB' && document.activeElement === current &&
          rect.top >= panel.top && rect.bottom <= panel.bottom;
      })()`);
      assert.ok(keptCode, "a rebuilt landing form keeps the active code field in view");
      await page.send("Emulation.clearDeviceMetricsOverride");

      // 3. Host Bob creates a room; browser Alice joins; Bob starts game.
      //    Verify DomPatcher preserves .seatbar + Alice's seat across Bob's pick, and verify that when Bob ends the
      //    game while Alice's focus is on the in-game-only Play button, focus lands inside .lobby.
      bob = new RoomConnection({
        url,
        storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      });
      const created = await bob.create("Bob", "maki");

      await page.evalJs(`(async () => {
        const name = document.querySelector('#player-name');
        name.value = 'Alice';
        name.dispatchEvent(new Event('input', { bubbles: true }));
        const codeInput = document.querySelector('#room-code');
        codeInput.value = ${JSON.stringify(created.code)};
        codeInput.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('[data-action="join"]').click();
        for (let i = 0; i < 40; i++) {
          if (document.querySelector('.lobby')) return true;
          await new Promise((r) => setTimeout(r, 100));
        }
        throw new Error('Alice did not join lobby');
      })()`);

      await bob.start();
      const bobEmotes: { from: string; emote: string }[] = [];
      bob.onEmote((from, emote) => bobEmotes.push({ from, emote }));
      await page.evalJs(`(async () => {
        for (let i = 0; i < 40; i++) {
          if (document.querySelector('.game-screen')) return true;
          await new Promise((r) => setTimeout(r, 100));
        }
        throw new Error('Alice did not enter game screen');
      })()`);

      // 3a. Emotes on PC (E opens wheel with "1–5 or click" hint, repeat E stays open, blocks M behind wheel,
      //     hub/corner clicks cancel, 2 triggers Miso Mad, Ctrl+1 triggers Chef's Kiss) and Phone (edge-clamped hold
      //     stays canceled on tremor AND selects visible LMAO sticker when dragged onto it).
      const emoteCheck = await page.evalJs<
        {
          wheelOpenedByE: boolean;
          wheelClosedByE: boolean;
          closedToOpener: string | null;
          mouseDismissKeptKeyboardFocus: boolean;
          closedFromTableBody: boolean;
          wheelHintText: string | null;
          wheelStayedOpenOnRepeat: boolean;
          wheelHasFocus: boolean;
          menuBlockedWhileWheelOpen: boolean;
          hubClickCanceled: boolean;
          cornerClickCanceled: boolean;
          rageCallout: string | null;
          smugCallout: string | null;
        }
      >(`(async () => {
        // A seat can reconnect while the first 3D frame is still loading. Global shortcuts
        // must leave the wheel closed and must not send a reaction behind the overlay.
        const app = document.getElementById('app');
        app.inert = true;
        for (const init of [{ key: 'e', code: 'KeyE' }, { key: '1', code: 'Digit1', ctrlKey: true }]) {
          const key = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true });
          if (!window.dispatchEvent(key)) throw new Error('emote shortcut intercepted while loading');
        }
        app.inert = false;
        // Focus an underlying control first, then press E -> wheel opens, shows "1–5 or click", steals focus, blocks M
        document.querySelector('[data-action="open-menu"]')?.focus();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true, cancelable: true }));
        const wheel = document.querySelector('.emote-wheel');
        const wheelOpenedByE = !!wheel && !wheel.hidden && wheel.classList.contains('click-mode');
        const wheelHintText = document.querySelector('.emote-hub-hint')?.textContent ?? null;
        const wheelHasFocus = document.activeElement === wheel;

        // Auto-repeated E keydown must NOT close the wheel; M dispatched on document.body must NOT open the menu behind it
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', repeat: true, bubbles: true, cancelable: true }));
        const wheelStayedOpenOnRepeat = !!wheel && !wheel.hidden;
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', code: 'KeyM', bubbles: true, cancelable: true }));
        const menuBlockedWhileWheelOpen = !document.querySelector('.paper-menu');

        // Pressing E again (non-repeat) must close the wheel and return focus to the opener;
        // clicking the hub with a real mouse (detail: 1) after keyboard Tab+E must also preserve data-shift-blocked;
        // opening & closing from document.body (the table) must preserve body focus so Shift-to-look stays unblocked.
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true, cancelable: true }));
        const wheelClosedByE = !!wheel && wheel.hidden;
        const closedToOpener = document.activeElement?.getAttribute('data-action') ?? null;

        // Reopen with E while open-menu has keyboard focus, then dismiss via mouse click (detail: 1) on the hub.
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true }));
        document.querySelector('[data-action="open-menu"]')?.focus();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true, cancelable: true }));
        const mr = wheel.getBoundingClientRect();
        document.querySelector('.emote-hub')?.dispatchEvent(
          new MouseEvent('click', { detail: 1, clientX: mr.left + mr.width / 2, clientY: mr.top + mr.height / 2, bubbles: true }),
        );
        const mouseDismissKeptKeyboardFocus =
          wheel.hidden &&
          document.activeElement?.getAttribute('data-action') === 'open-menu' &&
          (document.querySelector('#ui')?.hasAttribute('data-shift-blocked') ?? false);

        document.activeElement?.blur?.();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true, cancelable: true }));
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true, cancelable: true }));
        const closedFromTableBody = document.activeElement === document.body;
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true, cancelable: true }));

        // Clicking inside the visible center hub (35px from center) must cancel without sending an emote
        const wr = wheel.getBoundingClientRect();
        const wcx = wr.left + wr.width / 2, wcy = wr.top + wr.height / 2;
        wheel.dispatchEvent(new MouseEvent('click', { clientX: wcx + 35, clientY: wcy, bubbles: true }));
        const hubClickCanceled = wheel.hidden && !document.querySelector('.emote-card.is-self');

        // Reopen with E and click a transparent outer corner outside the circular ring -> cancels cleanly
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true, cancelable: true }));
        wheel.dispatchEvent(new MouseEvent('click', { clientX: wr.left + 2, clientY: wr.top + 2, bubbles: true }));
        const cornerClickCanceled = wheel.hidden && !document.querySelector('.emote-card.is-self');

        // Reopen with E and press 2 -> picks Miso Mad (rage)
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true, cancelable: true }));
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', code: 'Digit2', bubbles: true, cancelable: true }));
        const rageCallout = document.querySelector('.emote-card.is-self .emote-callout')?.textContent ?? null;

        // Wait past client cooldown, then press Ctrl+1 -> Chef's Kiss (smug)
        await new Promise((r) => setTimeout(r, 500));
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', code: 'Digit1', ctrlKey: true, bubbles: true, cancelable: true }));
        const smugCallout = document.querySelector('.emote-card.is-self .emote-callout')?.textContent ?? null;

        return {
          wheelOpenedByE,
          wheelClosedByE,
          closedToOpener,
          mouseDismissKeptKeyboardFocus,
          closedFromTableBody,
          wheelHintText,
          wheelStayedOpenOnRepeat,
          wheelHasFocus,
          menuBlockedWhileWheelOpen,
          hubClickCanceled,
          cornerClickCanceled,
          rageCallout,
          smugCallout,
        };
      })()`);
      assert.deepEqual(emoteCheck, {
        wheelOpenedByE: true,
        wheelClosedByE: true,
        closedToOpener: "open-menu",
        mouseDismissKeptKeyboardFocus: true,
        closedFromTableBody: true,
        wheelHintText: "1–5 or click",
        wheelStayedOpenOnRepeat: true,
        wheelHasFocus: true,
        menuBlockedWhileWheelOpen: true,
        hubClickCanceled: true,
        cornerClickCanceled: true,
        rageCallout: "MISO MAD!!",
        smugCallout: "CHEF'S KISS!",
      });

      // Real browser-level touch input via CDP Input.dispatchTouchEvent (exercises Chromium's real touch -> PointerEvent -> click pipeline):
      await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
      // 1) Edge-clamped hold at x=16, dragged 15px straight down outside the visible ring -> stays canceled (no Nani?!)
      await new Promise((r) => setTimeout(r, 500));
      await page.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: 16, y: 360, id: 1 }],
      });
      await new Promise((r) => setTimeout(r, 340));
      const wheelOpenedByTouch = await page.evalJs<boolean>(`!document.querySelector('.emote-wheel')?.hidden`);
      assert.equal(wheelOpenedByTouch, true, "Press-and-hold touch on stage must open the radial emote wheel");
      await page.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: 16, y: 375, id: 1 }],
      });
      const edgeDownActive = await page.evalJs<boolean>(`!!document.querySelector('.emote-wedge.active')`);
      await page.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      const edgeDownCallout = await page.evalJs<string | null>(
        `document.querySelector('.emote-card.is-self .emote-callout')?.textContent ?? null`,
      );
      assert.equal(edgeDownActive, false, "Dragging straight down outside a clamped wheel must not select a wedge");
      assert.equal(edgeDownCallout, "CHEF'S KISS!", "Releasing outside a clamped wheel must not fire an emote");

      // 2) Edge-clamped hold dragged into the displayed LMAO wedge (sector 3) -> fires LMAO cleanly
      await page.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: 16, y: 360, id: 2 }],
      });
      await new Promise((r) => setTimeout(r, 340));
      const clampedCenter = await page.evalJs<{ x: number; y: number }>(
        `(() => { const r = document.querySelector('.emote-wheel').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
      );
      await page.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: Math.round(clampedCenter.x - 56), y: Math.round(clampedCenter.y + 78), id: 2 }],
      });
      const edgeDragPickedLaugh = await page.evalJs<boolean>(
        `!!document.querySelector('.emote-wedge[data-sector="3"].active')`,
      );
      await page.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      const laughCallout = await page.evalJs<string | null>(
        `document.querySelector('.emote-card.is-self .emote-callout')?.textContent ?? null`,
      );
      assert.equal(edgeDragPickedLaugh, true, "Dragging into the clamped wheel's LMAO wedge must highlight sector 3");
      assert.equal(laughCallout, "HAHAHA!!", "Releasing over the LMAO wedge must fire LMAO");
      await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
      for (let i = 0; i < 20 && bobEmotes.length < 3; i++) await new Promise((r) => setTimeout(r, 50));
      assert.deepEqual(
        bobEmotes.map((e) => e.emote),
        ["rage", "smug", "laugh"],
        "Bob must receive all 3 emotes relayed over the room socket",
      );

      // Bob sends an emote back -> Alice sees labeled reaction card for Bob!
      bob.sendEmote("shock");
      const bobShockVisible = await page.evalJs<boolean>(`(async () => {
        for (let i = 0; i < 30; i++) {
          const pop = document.querySelector('.emote-card[data-emote="shock"]');
          if (pop && pop.textContent?.includes('Bob') && pop.textContent?.includes('NANI?!')) return true;
          await new Promise((r) => setTimeout(r, 50));
        }
        return false;
      })()`);
      assert.equal(bobShockVisible, true, "Alice must see Bob's labeled NANI?! emote card");
      const stacking = await page.evalJs<{
        layerDisplay: string;
        stageZ: string;
        stackZ: string;
        uiZ: string;
        wheelZ: string;
      }>(`(() => ({
        layerDisplay: getComputedStyle(document.querySelector('.emote-layer')).display,
        stageZ: getComputedStyle(document.querySelector('#stage')).zIndex,
        stackZ: getComputedStyle(document.querySelector('.emote-fallback-stack')).zIndex,
        uiZ: getComputedStyle(document.querySelector('#ui')).zIndex,
        wheelZ: getComputedStyle(document.querySelector('.emote-wheel')).zIndex,
      }))()`);
      assert.deepEqual(
        stacking,
        { layerDisplay: "contents", stageZ: "0", stackZ: "5", uiZ: "10", wheelZ: "55" },
        "Reaction cards must paint above #stage and strictly below #ui, while the wheel paints above #ui",
      );

      await page.evalJs(`(() => {
        document.querySelector('[data-action="reveal-tray"]')?.click();
      })()`);
      await new Promise((r) => setTimeout(r, 100));
      // No WebGL and a stalled first frame use the same visible hand. In a short window
      // every dish of a full two-player deal must be reachable by touch, even at the ends.
      await page.send("Emulation.setDeviceMetricsOverride", { width: 568, height: 320, deviceScaleFactor: 1, mobile: false });
      const accessible = await page.evalJs<boolean>(`(() => {
        const hand = document.querySelector('.a11y-hand.visible');
        if (!hand || hand.children.length !== 10 || getComputedStyle(hand).overflowY !== 'auto') return false;
        const reachable = (button) => {
          const r = button.getBoundingClientRect();
          return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === button;
        };
        hand.scrollTop = hand.scrollHeight;
        if (!reachable(hand.lastElementChild)) return false;
        hand.lastElementChild.focus();
        let current = hand;
        for (const pressed of ['true', 'false']) {
          current.lastElementChild.click();
          current = document.querySelector('.a11y-hand.visible');
          const last = current.lastElementChild;
          if (last.getAttribute('aria-pressed') !== pressed || document.activeElement !== last || !reachable(last)) return false;
        }
        current.scrollTop = 0;
        return reachable(current.firstElementChild);
      })()`);
      assert.ok(accessible, "both ends of the hand are reachable and selecting the last dish keeps focus visible");
      // Model Special Order with a Chopsticks bonus without depending on the random deal.
      await page.send("Emulation.setDeviceMetricsOverride", { width: 320, height: 680, deviceScaleFactor: 1, mobile: false });
      const clearDock = await page.evalJs<boolean>(`(() => {
        const dock = document.querySelector('.game-dock');
        const hand = document.querySelector('.a11y-hand.visible');
        const original = [...dock.childNodes];
        try {
          dock.innerHTML = '<button class="bonus-toggle"><svg></svg><span>1</span></button>' +
            '<div class="dock-slot"><select><option>Salmon Nigiri</option></select></div>' +
            '<button class="primary coral play"><svg></svg><span>Play <b>Special Order</b></span></button>';
          const bonus = dock.firstElementChild;
          const r = bonus.getBoundingClientRect();
          return dock.lastElementChild.getBoundingClientRect().top > r.bottom &&
            hand.getBoundingClientRect().bottom <= dock.getBoundingClientRect().top &&
            bonus.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        } finally {
          dock.replaceChildren(...original);
        }
      })()`);
      assert.ok(clearDock, "the fallback hand leaves a wrapped bonus dock reachable");
      const hudFits = await page.evalJs<boolean>(`(() => {
        const screen = document.querySelector('#ui');
        const turn = screen.querySelector('.status-pill > span:last-child');
        const label = turn.textContent;
        const banner = document.createElement('div');
        banner.className = 'reconnect-banner';
        banner.textContent = 'Reconnecting to the table...';
        const calls = document.createElement('span');
        calls.className = 'seat-calls';
        calls.innerHTML = '<span class="seat-call"><svg></svg><b>1</b></span>';
        const bounds = selector => screen.querySelector(selector).getBoundingClientRect();
        try {
          screen.append(banner);
          if (bounds('.reconnect-banner').bottom > bounds('.a11y-hand').top) return false;
          banner.remove();
          turn.textContent = 'Round over';
          if (bounds('.top-actions').right > innerWidth - 4 || !bounds('.round-dots .current').width) return false;
          screen.querySelector('.seat').append(calls);
          return !bounds('.look-hint').height || bounds('.seat-call').bottom <= bounds('.look-hint').top;
        } finally {
          turn.textContent = label;
          banner.remove();
          calls.remove();
        }
      })()`);
      assert.ok(hudFits, "reconnect, round label and call badges fit the narrow HUD");
      await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
      const railFits = await page.evalJs<boolean>(`(() => {
        const rail = document.querySelector('.seatbar');
        const seats = [...rail.children];
        try {
          while (rail.children.length < 8) rail.append(seats[0].cloneNode(true));
          const play = document.querySelector('.game-dock .play').getBoundingClientRect();
          return rail.scrollWidth > rail.clientWidth && play.bottom < rail.getBoundingClientRect().top;
        } finally {
          rail.replaceChildren(...seats);
        }
      })()`);
      assert.ok(railFits, "a scrolling eight-player rail leaves the entire Play button clear");
      await page.send("Emulation.clearDeviceMetricsOverride");
      const capturedAlice = await page.evalJs<boolean>(`(() => {
        const rail = document.querySelector('.seatbar');
        const aliceSeat = rail?.querySelector('.seat.me')?.parentElement ?? null;
        window.__railBefore = rail;
        window.__aliceSeatBefore = aliceSeat;
        document.querySelector('.a11y-hand button')?.click();
        return rail instanceof Element && aliceSeat instanceof Element;
      })()`);
      assert.equal(capturedAlice, true, "Alice's seatbar node must exist before Bob picks");

      const bobCard = bob.state.view!.game!.hand[0]!;
      await bob.act({ type: "pick", cardIds: [bobCard.id] });

      const peerReuse = await page.evalJs<{ sameRail: boolean; aliceFound: boolean; sameAliceSeat: boolean; bobReady: boolean }>(`(async () => {
        for (let i = 0; i < 40; i++) {
          const rail = document.querySelector('.seatbar');
          const bobSeat = rail ? ([...rail.children].find((li) => li.textContent.includes('Bob')) ?? null) : null;
          if (bobSeat?.querySelector('.seat.ready')) break;
          await new Promise((r) => setTimeout(r, 50));
        }
        const rail = document.querySelector('.seatbar');
        const aliceSeat = rail?.querySelector('.seat.me')?.parentElement ?? null;
        const bobSeat = rail ? ([...rail.children].find((li) => li.textContent.includes('Bob')) ?? null) : null;
        return {
          sameRail: rail instanceof Element && rail === window.__railBefore,
          aliceFound: aliceSeat instanceof Element,
          sameAliceSeat: aliceSeat instanceof Element && aliceSeat === window.__aliceSeatBefore,
          bobReady: !!bobSeat?.querySelector('.seat.ready'),
        };
      })()`);
      assert.deepEqual(peerReuse, { sameRail: true, aliceFound: true, sameAliceSeat: true, bobReady: true });

      // Focus the in-game-only Play button, then host Bob ends the game -> focus must land inside .lobby!
      const playFocused = await page.evalJs<boolean>(`(() => {
        const btn = document.querySelector('[data-action="play"]');
        if (!btn || btn.disabled) return false;
        btn.focus();
        return document.activeElement === btn;
      })()`);
      assert.equal(playFocused, true, "Play button must hold focus before host ends game");

      const bobView = bob.state.view!;
      await bob.endGame({ code: bobView.code, revision: bobView.revision });

      const lobbyFocus = await page.evalJs<{ inLobby: boolean; focusedInLobby: boolean; activeAction: string | null }>(`(async () => {
        for (let i = 0; i < 40; i++) {
          if (document.querySelector('.lobby')) break;
          await new Promise((r) => setTimeout(r, 100));
        }
        return {
          inLobby: !!document.querySelector('.lobby'),
          focusedInLobby: !!document.activeElement?.closest('.lobby'),
          activeAction: document.activeElement?.getAttribute('data-action') ?? null,
        };
      })()`);
      assert.equal(lobbyFocus.inLobby, true);
      assert.equal(lobbyFocus.focusedInLobby, true, `Expected focus inside .lobby, got ${lobbyFocus.activeAction}`);
      assert.deepEqual(page.errors, []);
    } finally {
      bob?.dispose();
      await page.close();
    }
  });

  for (const webgl of [false, true]) {
    it(`shows a playable restaurant backdrop when WebGL ${webgl ? "draws solid white" : "is unavailable"}`, async () => {
      const page = await openBrowserPage("about:blank", { webgl, windowSize: "840,540", ignoreWebglErrors: true });
      try {
        await page.send("Page.enable");
        if (webgl) {
          await page.send("Page.addScriptToEvaluateOnNewDocument", {
            source: `(() => {
              // A live context, working shader links and draw calls, but no picture.
              const gl = WebGL2RenderingContext.prototype;
              for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
                gl[name] = function() {
                  window.__white = true;
                  this.clearColor(1, 1, 1, 1);
                  this.clear(this.COLOR_BUFFER_BIT);
                };
              }
            })();`,
          });
        }
        await page.send("Page.navigate", { url: `${url}/` });
        for (let i = 0; i < 100; i++) {
          if (await page.evalJs(`!!document.querySelector('#app:not([inert]) #entry-form')`)) break;
          await new Promise((r) => setTimeout(r, 200));
        }
        const state = await page.evalJs(`(async () => {
          const image = new Image();
          image.src = getComputedStyle(document.getElementById('stage')).backgroundImage.slice(5, -2);
          await image.decode();
          return {
            drew: !!window.__white,
            backdrop: image.naturalWidth > 0,
            playable: !!document.querySelector('#app:not([inert]) #entry-form'),
            camera: !!document.querySelector('[data-action="photo-mode"]'),
            notice: document.querySelector('.scene-notice')?.checkVisibility(),
          };
        })()`);
        assert.deepEqual(state, { drew: webgl, backdrop: true, playable: true, camera: false, notice: true });
        assert.deepEqual(page.errors, []);
      } finally {
        await page.close();
      }
    });
  }

  // Rendering the buttons precedes the first scene draw. Click only after the loading overlay releases input.
  async function waitForPhotoButton(page: CdpSession): Promise<void> {
    for (let i = 0; i < 200; i++) {
      if (await page.evalJs<boolean>(`!!document.querySelector('#app:not([inert]) [data-action="photo-mode"]')`)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.fail("photo button unavailable after loading");
  }

  it("enters photo mode from the landing screen, shows only its controls, and leaves by Escape or the Exit button", async () => {
    const page = await openBrowserPage(`${url}/`, { webgl: true, windowSize: "1280,800" });
    const state = `({
      screen: document.querySelector('#ui')?.className ?? '',
      form: !!document.querySelector('#entry-form'),
      topbar: !!document.querySelector('.topbar'),
      shutter: !!document.querySelector('[data-action="photo-shutter"]'),
      exit: !!document.querySelector('[data-action="photo-exit"]'),
      focus: document.activeElement?.getAttribute('data-action') ?? null,
    })`;
    try {
      await waitForPhotoButton(page);
      const landing = await page.evalJs<Record<string, unknown>>(state);
      assert.deepEqual(landing, { screen: "landing-screen", form: true, topbar: true, shutter: false, exit: false, focus: null });

      for (const leave of ["escape", "button"] as const) {
        await page.evalJs(`document.querySelector('[data-action="photo-mode"]').click()`);
        await new Promise((r) => setTimeout(r, 100));
        const photo = await page.evalJs<Record<string, unknown>>(state);
        assert.deepEqual(photo, { screen: "photo-screen", form: false, topbar: false, shutter: true, exit: true, focus: "photo-shutter" });

        if (leave === "escape") {
          await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
          await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
        } else {
          await page.evalJs(`document.querySelector('[data-action="photo-exit"]').click()`);
        }
        await new Promise((r) => setTimeout(r, 100));
        const back = await page.evalJs<Record<string, unknown>>(state);
        assert.deepEqual(back, { screen: "landing-screen", form: true, topbar: true, shutter: false, exit: false, focus: "photo-mode" });
      }

      assert.deepEqual(page.errors, []);
    } finally {
      await page.close();
    }
  });

  it("looks with the mouse locked in photo mode: Shift gives the cursor back and takes the mouse again, running does not, leaving lets go", async () => {
    const page = await openBrowserPage(`${url}/`, { webgl: true, windowSize: "1280,800" });
    const key = async (type: "keyDown" | "keyUp", code: string, k: string): Promise<void> => {
      await page.send("Input.dispatchKeyEvent", { type, code, key: k });
    };
    const locked = (): Promise<string | null> =>
      page.evalJs<string | null>(`document.pointerLockElement ? document.pointerLockElement.id : null`);
    const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 150));
    try {
      await waitForPhotoButton(page);
      // A real click (the browser grants the lock only after a user gesture), not a script's click().
      const [x, y] = await page.evalJs<[number, number]>(`(() => {
        const r = document.querySelector('[data-action="photo-mode"]').getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
      })()`);
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
      await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(await locked(), "stage", "entering photo mode takes the mouse");

      await key("keyDown", "ShiftLeft", "Shift");
      await key("keyUp", "ShiftLeft", "Shift");
      await settle();
      assert.equal(await locked(), null, "a lone Shift tap gives the cursor back");
      await key("keyDown", "ShiftLeft", "Shift");
      await key("keyUp", "ShiftLeft", "Shift");
      await settle();
      assert.equal(await locked(), "stage", "and the next one takes the mouse again");

      // Shift held to run, with a walk key in between, is a run and no tap.
      await key("keyDown", "ShiftLeft", "Shift");
      await key("keyDown", "KeyW", "w");
      await key("keyUp", "KeyW", "w");
      await key("keyUp", "ShiftLeft", "Shift");
      await settle();
      assert.equal(await locked(), "stage", "running does not release the mouse");

      await page.evalJs(`document.querySelector('[data-action="photo-exit"]').click()`);
      await settle();
      assert.equal(await locked(), null, "leaving photo mode lets go of the mouse");

      // Opened without a mouse (a keyboard's or assistive technology's click has no mouse behind it): the mouse stays free.
      await page.evalJs(`document.querySelector('[data-action="photo-mode"]').click()`);
      await settle();
      assert.equal(await page.evalJs<boolean>(`document.querySelector('#ui').className === 'photo-screen'`), true);
      assert.equal(await locked(), null, "a click that is no mouse's does not take the mouse");
      assert.deepEqual(page.errors, []);
    } finally {
      await page.close();
    }
  });
});
