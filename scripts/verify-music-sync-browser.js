// Run on a fresh landing page (dev server, any width): import('/scripts/verify-music-sync-browser.js') and call the
// default export; at a table, call verifyMusicRowSync instead (the Table options row). Checks that a music choice changed in another tab (a storage event, or the tab shown again) updates
// the music toggle in place, keeps the rest of the page (nodes, focus, selection) and the render cache in line, so a
// later render or a local click shows the right state. Restores the stored choice afterwards.
/** The SVG markup the game's icon set gives `name`, as the DOM serializes it (compared with what a toggle shows). */
async function expectedIcon(name) {
  const { icon } = await import('/src/client/ui.ts');
  const template = document.createElement('template');
  template.innerHTML = icon(name);
  return template.content.querySelector('svg')?.outerHTML ?? '';
}
const shownIcon = (el) => el.querySelector('svg')?.outerHTML ?? '';

/**
 * The track is heard: unpaused, not muted, with volume, data to play, and its playback time moving forward between two
 * readings (a seek alone can set a time), within 3 seconds.
 */
function heard(track) {
  const deadline = performance.now() + 3000;
  let seen = -1;
  return new Promise((resolve) => {
    const tick = () => {
      const audible = !track.paused && !track.muted && track.volume > 0 && track.readyState >= 3;
      if (audible && seen > 0 && track.currentTime > seen) return resolve(true);
      if (audible && track.currentTime > 0 && seen < 0) seen = track.currentTime;
      if (performance.now() > deadline) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
}

/**
 * The music and music-off icons, each its own drawing: present, different from each other, and neither the fallback
 * the icon set gives a name it does not know (a missing definition would otherwise be expected and shown alike).
 */
async function musicIcons() {
  const [on, off, fallback] = await Promise.all([expectedIcon('music'), expectedIcon('music-off'), expectedIcon('no-such-icon')]);
  if (!on || !off || on === off || on === fallback || off === fallback) throw new Error('The icon set has no distinct music and music-off icons.');
  return { on, off };
}

export default async function verifyMusicSync() {
  const KEY = 'sushi-go-party:music-muted';
  const root = document.getElementById('ui');
  const nameInput = () => document.getElementById('player-name');
  if (!root || !(nameInput() instanceof HTMLInputElement)) throw new Error('Open a fresh landing page.');
  const toggle = () => root.querySelector('[data-action="toggle-music"]');
  // Each state against its own icon from the icon set (not one learned from the toggle).
  const { on: onIcon, off: offIconMarkup } = await musicIcons();
  // Read after the awaits above: a change made meanwhile in another tab is what cleanup restores.
  const original = localStorage.getItem(KEY);
  const onShown = (el) => shownIcon(el) === onIcon;
  const offIcon = (el) => shownIcon(el) === offIconMarkup;
  // The icon-only button keeps its accessible name (aria-pressed says the state).
  const named = (el) => el.getAttribute('aria-label') === 'Music';
  const stored = (value) => {
    if (value === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, value);
  };
  const otherTab = (value) => {
    stored(value);
    window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: value }));
  };
  // Any render not caused by music (main.ts renders on fullscreenchange). The storage, render and click handlers all
  // run synchronously, so each check reads their effect at once: no wait lets a socket update (a peer, a turn)
  // rebuild the page in between and be taken for the music update.
  const unrelatedRender = () => {
    document.dispatchEvent(new Event('fullscreenchange'));
  };
  const results = {};
  try {
    otherTab(null);
    unrelatedRender();
    // Queried after the setup render, which may have replaced an input edited before the check began.
    const name = nameInput();
    name.focus();
    name.value = 'Hello';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    const input = nameInput();
    input.focus();
    input.setSelectionRange(1, 4, 'backward');
    const header = root.querySelector('.topbar');
    const button = toggle();

    otherTab('1');
    results.outsideOff =
      toggle() === button &&
      button.getAttribute('aria-pressed') === 'false' &&
      offIcon(button) &&
      named(button) &&
      root.querySelector('.topbar') === header &&
      document.getElementById('player-name') === input &&
      document.activeElement === input &&
      input.selectionStart === 1 &&
      input.selectionEnd === 4 &&
      input.selectionDirection === 'backward';

    // Straight after the outside change, with no render between: the local toggle must still show what it does.
    toggle().click();
    results.localOnAfterOutsideOff = toggle().getAttribute('aria-pressed') === 'true' && onShown(toggle()) && named(toggle()) && localStorage.getItem(KEY) === '0';

    const headerNow = root.querySelector('.topbar');
    otherTab('1');
    unrelatedRender();
    results.renderKeepsHeader = root.querySelector('.topbar') === headerNow && toggle().getAttribute('aria-pressed') === 'false';

    // Music off here now: an outside change to on, then a local click straight after.
    otherTab('0');
    toggle().click();
    results.localOffAfterOutsideOn = toggle().getAttribute('aria-pressed') === 'false' && offIcon(toggle()) && named(toggle()) && localStorage.getItem(KEY) === '1';

    // Off here: outside on, then a render: on, with the same header.
    const headerBeforeOn = root.querySelector('.topbar');
    otherTab('0');
    unrelatedRender();
    results.renderKeepsHeaderOn = root.querySelector('.topbar') === headerBeforeOn && toggle().getAttribute('aria-pressed') === 'true' && onShown(toggle());
    otherTab('1');
    unrelatedRender();

    // Off here: outside on, then off again, then a render: off, with the same header.
    const headerOff = root.querySelector('.topbar');
    otherTab('0');
    otherTab('1');
    unrelatedRender();
    results.outsideFlipBack = root.querySelector('.topbar') === headerOff && toggle().getAttribute('aria-pressed') === 'false' && offIcon(toggle());

    otherTab('0');
    // Rendered on, so the step below starts from the real music-on icon.
    unrelatedRender();
    if (!onShown(toggle())) throw new Error('The music toggle does not show music on before the tab-shown step.');

    // The tab shown again after a change made elsewhere, before that tab's storage event arrives.
    const field = nameInput();
    field.focus();
    field.setSelectionRange(1, 4, 'backward');
    const headerShown = root.querySelector('.topbar');
    let hidden = true;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event('visibilitychange'));
    stored('1');
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    results.shownAfterOutsideOff =
      toggle().getAttribute('aria-pressed') === 'false' &&
      offIcon(toggle()) &&
      named(toggle()) &&
      root.querySelector('.topbar') === headerShown &&
      nameInput() === field &&
      document.activeElement === field &&
      field.selectionStart === 1 &&
      field.selectionEnd === 4 &&
      field.selectionDirection === 'backward';
    // A render after it keeps the header and its off toggle (the cache followed the in-place update). The edited name
    // form is parsed again by any render, as always (not checked here).
    unrelatedRender();
    results.renderAfterShown = root.querySelector('.topbar') === headerShown && toggle().getAttribute('aria-pressed') === 'false' && offIcon(toggle());

    // Off here: another tab clears its storage (a storage event with a null key) -> back to the default, on.
    stored(null);
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    results.clearedElsewhere = toggle().getAttribute('aria-pressed') === 'true' && onShown(toggle());
  } finally {
    delete document.hidden;
    otherTab(original);
  }
  return { ok: Object.values(results).every(Boolean), ...results };
}

// Run at a table (lobby or match): the labelled Music row in Table options follows a change made in another tab, its
// accessible name with its visible text, in place, and the menu's other buttons stay the same nodes after a render.
export async function verifyMusicRowSync() {
  const KEY = 'sushi-go-party:music-muted';
  const root = document.getElementById('ui');
  const more = () => root?.querySelector('[data-action="toggle-more"]');
  if (!more()) throw new Error('Open a table (lobby or match).');
  const otherTab = (value) => {
    if (value === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, value);
    window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: value }));
  };
  const row = () => root.querySelector('#more-panel [data-action="toggle-music"]');
  // Name, visible text and icon all show the action, each state against its own icon from the icon set.
  const { on: onIcon, off: offIcon } = await musicIcons();
  // Read after the awaits above: a change made meanwhile in another tab is what cleanup restores.
  const original = localStorage.getItem(KEY);
  const named = (el, text, on) =>
    el.getAttribute('aria-label') === text && el.textContent.trim() === text && !el.hasAttribute('aria-pressed') && shownIcon(el) === (on ? onIcon : offIcon);
  const results = {};
  try {
    // From music on, rendered (whatever the stored choice was before).
    otherTab('0');
    document.dispatchEvent(new Event('fullscreenchange'));
    // Queried now: a render meanwhile (a peer, a turn) may have replaced the header.
    if (!row()) more()?.click();
    const button = row();
    const leave = root.querySelector('#more-panel [data-action="leave"]');
    if (!button || !leave) throw new Error('Table options has no Music row or Leave table button.');
    // The handlers run synchronously: each check reads their effect at once, before a socket update can intervene.
    const render = () => {
      document.dispatchEvent(new Event('fullscreenchange'));
    };
    const sameMenu = () => row() === button && root.querySelector('#more-panel [data-action="leave"]') === leave;
    // Each outside change is followed by a render of its own, so a cache left behind by either one shows.
    otherTab('1');
    results.rowOff = sameMenu() && named(button, 'Turn music on', false);
    render();
    results.renderKeepsMenuOff = sameMenu() && named(button, 'Turn music on', false);
    otherTab('0');
    results.rowOn = sameMenu() && named(button, 'Turn music off', true);
    render();
    results.renderKeepsMenuOn = sameMenu() && named(button, 'Turn music off', true);
  } finally {
    otherTab(original);
  }
  return { ok: Object.values(results).every(Boolean), ...results };
}

// The two first-click checks below click with element.click(), which gives no user activation: run them where such a
// click may start audio (Chrome driven by DevTools/automation, as the project's browser checks are). In a browser that
// insists on a real gesture (Safari), they can report a failure the game does not have; check by hand there.

// Run on a freshly loaded page, before any click, with music on (landing page or a table). The clicks that decide on
// their own (Sound, Table options, and Music turning it off) start no audio: no audio element is even created; Music
// turning it on again then does. Counts the elements the game creates, then restores the choices it changed.
export async function verifyFirstClickSilence() {
  const root = document.getElementById('ui');
  const KEY = 'sushi-go-party:music-muted';
  const original = localStorage.getItem(KEY);
  const RealAudio = window.Audio;
  let created = 0;
  let last = null;
  window.Audio = function (...args) {
    created += 1;
    last = new RealAudio(...args);
    return last;
  };
  const click = (action) => {
    const el = root.querySelector('[data-action="' + action + '"]');
    if (!el) throw new Error('No ' + action + ' control on this page.');
    el.click();
  };
  const results = {};
  try {
    const atTable = root.querySelector('[data-action="toggle-more"]') !== null;
    if (atTable) {
      click('toggle-more');
      results.tableOptionsSilent = created === 0;
    }
    // Each Sound click really toggles sound effects (a disabled or dead control would prove nothing).
    const soundState = () => {
      const el = root.querySelector('[data-action="toggle-sound"]');
      return el ? (el.getAttribute('aria-pressed') ?? '') + '|' + (el.getAttribute('aria-label') ?? '') : null;
    };
    const soundBefore = soundState();
    click('toggle-sound');
    const soundFlipped = soundState();
    click('toggle-sound');
    results.soundSilent = created === 0 && soundFlipped !== soundBefore && soundState() === soundBefore;
    const music = root.querySelector('[data-action="toggle-music"]');
    const on = music?.getAttribute('aria-pressed') === 'true' || music?.getAttribute('aria-label') === 'Turn music off';
    if (!on) throw new Error('Load the page fresh with music on, before any click.');
    click('toggle-music');
    results.musicOffSilent = created === 0 && localStorage.getItem(KEY) === '1';
    click('toggle-music');
    // The one element it creates is heard (not only created, or asked to play).
    results.musicOnPlays = created === 1 && last !== null && (await heard(last)) && localStorage.getItem(KEY) === '0';
    if (atTable) click('toggle-more');
  } finally {
    window.Audio = RealAudio;
    if (original === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, original);
  }
  return { ok: Object.values(results).every(Boolean), ...results };
}

// Run on a freshly loaded page, before any click, with music on: an ordinary click (on the page, not on a control)
// starts the soundtrack. Checks the one audio element it creates is playing.
export async function verifyFirstClickPlays() {
  // The app must have started (its click listener is in place once it has rendered its controls).
  if (!document.querySelector('[data-action="toggle-music"], [data-action="toggle-more"]')) throw new Error('Open the game first.');
  const RealAudio = window.Audio;
  const made = [];
  window.Audio = function (...args) {
    const track = new RealAudio(...args);
    made.push(track);
    return track;
  };
  try {
    document.body.click();
    const ordinaryClickPlays = made.length === 1 && (await heard(made[0]));
    return { ok: ordinaryClickPlays, ordinaryClickPlays };
  } finally {
    window.Audio = RealAudio;
  }
}
