// DOM render cost replay: records what main.ts render() writes into #ui during a real game, then replays the same
// sequence as (a) full innerHTML rebuilds and (b) a keyed patch of changed top-level regions / changed seats.
// In a seated game page: const b = await import('/scripts/bench/dom-render-replay.js'); b.record(); ...play...; await b.replay();
// record() watches #ui's own children only, so it captures every render of a full-rebuild render() (the pre-keyed
// baseline); against the keyed render it sees region swaps but misses seat-only patches.
// Drive the game with scripts/scene-peers.ts --host --peers=7 --start=8 and scripts/verify-game-ui-browser.js.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Normalises what render() adds after parsing (focus ids, dialog entrance state) and the tally clock. */
export const normalise = (html) =>
  html
    .replace(/ data-fid="[^"]*"/g, '')
    .replace(/ class="modal-shade steady"/g, ' class="modal-shade"')
    .replace(/--t0:-?\d+ms/g, '--t0:0ms')
    .replace(/--fill:[\d.]+/g, '--fill:0')
    .replace(/(<strong class="tally-total"[^>]*>)[^<]*/g, '$1');

export function record() {
  const ui = document.getElementById('ui');
  const seq = (window.__domReplay = []);
  window.__domReplayObserver?.disconnect();
  window.__domReplayObserver = new MutationObserver(() => {
    if (!ui.classList.contains('game-screen')) return;
    seq.push(normalise(ui.innerHTML));
  });
  window.__domReplayObserver.observe(ui, { childList: true });
  return { recording: true };
}

function regionsOf(html, tpl) {
  tpl.innerHTML = html;
  return [...tpl.content.children].map((el) => ({
    html: el.outerHTML,
    head: el.outerHTML.slice(0, el.outerHTML.indexOf('>') + 1),
    items: el.classList.contains('seatbar') ? [...el.children].map((k) => k.outerHTML) : null,
  }));
}

export async function replay({ seq = window.__domReplay, rounds = 3 } = {}) {
  window.__domReplayObserver?.disconnect();
  const ui = document.getElementById('ui');
  const saved = ui.innerHTML;
  const tpl = document.createElement('template');
  const regions = seq.map((h) => regionsOf(h, tpl));
  const parse = (html) => {
    const t = document.createElement('template');
    t.innerHTML = html;
    return t.content.firstElementChild;
  };
  const flush = () => {
    const rail = ui.querySelector('.seatbar');
    if (rail) rail.scrollLeft = 0;
    else void ui.offsetWidth;
  };
  const full = (i) => {
    ui.innerHTML = seq[i];
  };
  let prev = null;
  const keyed = (i) => {
    const next = regions[i];
    const kids = [...ui.children];
    if (!prev || prev.length !== next.length || kids.length !== next.length) ui.innerHTML = seq[i];
    else
      next.forEach((r, k) => {
        const was = prev[k];
        if (r.html === was.html) return;
        if (r.items && was.items && r.head === was.head && r.items.length === was.items.length && kids[k].children.length === r.items.length) {
          const seats = [...kids[k].children];
          r.items.forEach((item, s) => {
            if (item !== was.items[s]) seats[s].replaceWith(parse(item));
          });
        } else kids[k].replaceWith(parse(r.html));
      });
    prev = next;
  };
  const run = async (step) => {
    prev = null;
    let dom = 0;
    let layout = 0;
    for (let i = 0; i < seq.length; i++) {
      const t0 = performance.now();
      step(i);
      const t1 = performance.now();
      flush();
      const t2 = performance.now();
      dom += t1 - t0;
      layout += t2 - t1;
      await sleep(0);
    }
    return { domMs: +(dom / seq.length).toFixed(2), styleLayoutMs: +(layout / seq.length).toFixed(2) };
  };
  const out = { renders: seq.length, bytesPerRender: Math.round(seq.reduce((n, h) => n + h.length, 0) / seq.length), full: [], keyed: [] };
  for (let r = 0; r < rounds; r++) {
    out.full.push(await run(full));
    out.keyed.push(await run(keyed));
  }
  tpl.innerHTML = seq[seq.length - 1];
  out.keyedDomEqualsFull = ui.innerHTML === tpl.innerHTML;
  ui.innerHTML = saved;
  return out;
}
