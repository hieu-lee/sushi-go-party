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
const CDP_TIMEOUT_MS = 15_000;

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
          window.__firstFrame = null;
          const origGetCtx = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function(...args) {
            const ctx = origGetCtx.apply(this, args);
            if (ctx && (args[0] === 'webgl2' || args[0] === 'webgl')) {
              glCtx = ctx;
              const origBind = ctx.bindFramebuffer.bind(ctx);
              ctx.bindFramebuffer = (target, fb) => {
                if (target === ctx.FRAMEBUFFER || target === ctx.DRAW_FRAMEBUFFER) boundFb = fb;
                return origBind(target, fb);
              };
              for (const fn of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
                if (typeof ctx[fn] !== 'function') continue;
                const orig = ctx[fn].bind(ctx);
                ctx[fn] = (...a) => {
                  if (boundFb === null) canvasDraws += 1;
                  return orig(...a);
                };
              }
            }
            return ctx;
          };
          const origRaf = window.requestAnimationFrame.bind(window);
          window.requestAnimationFrame = (cb) => origRaf((ts) => {
            canvasDraws = 0;
            cb(ts);
            if (!window.__firstFrame && glCtx) {
              window.__firstFrame = {
                canvasDraws,
                glError: glCtx.getError(),
                contextLost: glCtx.isContextLost(),
                width: glCtx.drawingBufferWidth,
                height: glCtx.drawingBufferHeight,
              };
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
      await page.evalJs(`(async () => {
        for (let i = 0; i < 40; i++) {
          if (document.querySelector('.game-screen')) return true;
          await new Promise((r) => setTimeout(r, 100));
        }
        throw new Error('Alice did not enter game screen');
      })()`);

      await page.evalJs(`(() => {
        document.querySelector('[data-action="reveal-tray"]')?.click();
      })()`);
      await new Promise((r) => setTimeout(r, 100));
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
});
