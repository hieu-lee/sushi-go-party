// In-game render() cost: per-render main-thread time by phase, long tasks and <img> elements inserted into #ui.
// main.ts has no timing hook, so add one temporarily (never commit it) and remove it afterwards:
//   first line of render():        const __t0 = performance.now();
//   just before syncScene(...):    const __t1 = performance.now();
//   last line of render():         window.__rp?.(__t0, __t1, performance.now(), uiEl.className, game?.phase ?? "");
// `dom` is __t0..__t1 (state reconcile, markup, DOM write, forced layout, focus); `total` adds scene sync and effects.
// In the seated page: const p = await import('/scripts/bench/render-probe.js'); p.start(); ...play...; p.stop();
// sameState() times re-renders of an unchanged state (what busy toggles and voice/fullscreen events cost).
const stats = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const pick = (q) => +(s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0).toFixed(2);
  const sum = s.reduce((a, b) => a + b, 0);
  return { n: s.length, mean: +(sum / (s.length || 1)).toFixed(2), p50: pick(0.5), p95: pick(0.95), max: pick(1), sum: Math.round(sum) };
};

/**
 * What render() itself adds to parsed markup (the paper menu's motion, and its measured header: data-head-fixed and
 * --menu-head, see fitMenuHeader in main.ts), and the live tally's clock (offsets, fills, running totals).
 */
const normalise = (html) =>
  html
    .replace(/ class="modal-shade steady"/g, ' class="modal-shade"')
    .replace(/(<section class="paper-menu)(?: leaving)?"([^>]*?)>/g, (_, open, attrs) => {
      // Only what render() and fitMenuHeader set: any other inline style still shows as a mismatch.
      const rest = attrs
        .replace(/ data-head-fixed=""/, '')
        .replace(/ style="([^"]*)"/, (_m, css) => {
          const kept = css
            .split(';')
            .map((d) => d.trim())
            .filter((d) => d && !['animation', '--menu-head'].includes(d.slice(0, d.indexOf(':')).trim()))
            .join('; ');
          return kept ? ` style="${kept};"` : '';
        });
      return `${open}"${rest}>`;
    })
    .replace(/--t0:-?\d+ms/g, '--t0:0ms')
    .replace(/--fill:\s?[\d.]+;?/g, '')
    .replace(/<span class="tally-fill" aria-hidden="true" style="">/g, '<span class="tally-fill" aria-hidden="true">')
    .replace(/(<strong class="tally-total"[^>]*>)[^<]*/g, '$1');

/**
 * `check`: after every render, compares #ui with a fresh parse of the full markup render() produced (needs one more
 * temporary line at the end of patchUi: window.__rpHtml?.(next.map((r) => r.html).join(""))). Not for timing runs.
 */
export function start({ check = false } = {}) {
  stop();
  const ui = document.getElementById('ui');
  const log = [];
  const long = [];
  const mismatches = [];
  let checked = 0;
  let imgs = 0;
  let fullHtml = null;
  const tpl = document.createElement('template');
  if (check) window.__rpHtml = (html) => (fullHtml = html);
  window.__rp = (t0, t1, t2, cls, phase) => {
    log.push({ dom: t1 - t0, total: t2 - t0, screen: cls.split(' ')[0], phase });
    if (fullHtml === null) return;
    tpl.innerHTML = fullHtml;
    fullHtml = null;
    checked += 1;
    const want = normalise(tpl.innerHTML);
    const got = normalise(ui.innerHTML);
    if (want !== got && mismatches.length < 5) {
      let i = 0;
      while (want[i] === got[i]) i++;
      mismatches.push({ phase, at: i, want: want.slice(i - 80, i + 120), got: got.slice(i - 80, i + 120) });
    }
  };
  const lt = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) long.push(e.duration);
  });
  lt.observe({ type: 'longtask' });
  const mo = new MutationObserver((records) => {
    for (const r of records)
      for (const n of r.addedNodes)
        if (n instanceof Element) imgs += (n.tagName === 'IMG' ? 1 : 0) + n.getElementsByTagName('img').length;
  });
  mo.observe(ui, { childList: true, subtree: true });
  window.__renderProbe = {
    log,
    long,
    imgs: () => imgs,
    check: () => ({ checked, mismatches }),
    stop: () => (lt.disconnect(), mo.disconnect(), delete window.__rp, delete window.__rpHtml),
  };
  return { probing: true, check };
}

export function stop() {
  const p = window.__renderProbe;
  if (!p) return null;
  p.stop();
  delete window.__renderProbe;
  const byPhase = {};
  for (const r of p.log) (byPhase[r.phase || r.screen] ??= []).push(r);
  const summary = { renders: p.log.length, domCheck: p.check(), dom: stats(p.log.map((r) => r.dom)), total: stats(p.log.map((r) => r.total)), imgsInserted: p.imgs(), longTasks: stats(p.long) };
  summary.phases = Object.fromEntries(Object.entries(byPhase).map(([k, rs]) => [k, { dom: stats(rs.map((r) => r.dom)), total: stats(rs.map((r) => r.total)) }]));
  return summary;
}

/** Re-renders the unchanged state `n` times through a public event (fullscreenchange only calls render()). */
export async function sameState(n = 40) {
  const ui = document.getElementById('ui');
  const times = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    document.dispatchEvent(new Event('fullscreenchange'));
    void ui.offsetWidth;
    times.push(performance.now() - t0);
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  }
  return stats(times);
}
