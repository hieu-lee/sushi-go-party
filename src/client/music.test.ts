import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Music, startMusicOnGesture, type MediaControls, type MusicHost, type TrackLike } from './music';

const named = (name: string): Error => Object.assign(new Error(name), { name });

/** Behaves like an `<audio>` element in the ways the music relies on. */
class FakeTrack implements TrackLike {
  loop = false;
  paused = true;
  error: Error | null = null;
  plays = 0;
  /** The error the next play() rejects with, or null to play. */
  refuse: string | null = null;
  /** play() stays pending until the test settles it (or a pause aborts it). */
  hold = false;
  private pending: { resolve: () => void; reject: (e: Error) => void } | null = null;
  private listeners = { play: [] as (() => void)[], playing: [] as (() => void)[], pause: [] as (() => void)[], error: [] as (() => void)[] };
  addEventListener(type: 'play' | 'playing' | 'pause' | 'error', listener: () => void): void {
    this.listeners[type].push(listener);
  }
  /** Playback begins: queued like a browser's, and delivered even if the element paused again meanwhile. */
  private queuePlaying(): void {
    queueMicrotask(() => {
      for (const listener of this.listeners.playing) listener();
    });
  }
  /** Play and playing events queued before a pause, delivered after it (the element is paused again by then). */
  lateStartEvents(): void {
    for (const listener of this.listeners.play) listener();
    for (const listener of this.listeners.playing) listener();
  }
  /** The browser starting it by itself (Android resuming after an audio interruption). */
  resumeBySystem(): void {
    this.paused = false;
    for (const listener of this.listeners.play) listener();
    for (const listener of this.listeners.playing) listener();
  }
  /** The file failing after it began to play (a range request lost). */
  failWhilePlaying(): void {
    this.error = named('MEDIA_ERR_NETWORK');
    for (const listener of this.listeners.error) listener();
  }
  play(): Promise<void> {
    this.plays += 1;
    // A refused play leaves the element paused; a file that failed to load leaves it unpaused, with an error.
    if (this.refuse === 'NotAllowedError') return Promise.reject(named(this.refuse));
    this.paused = false;
    if (this.refuse) {
      this.error = named(this.refuse);
      return Promise.reject(named(this.refuse));
    }
    // No longer paused from the call on (and `play` fires), even while the promise waits for the data.
    for (const listener of this.listeners.play) listener();
    if (this.hold)
      return new Promise((resolve, reject) => {
        this.pending = { resolve, reject };
      });
    this.queuePlaying();
    return Promise.resolve();
  }
  pause(): void {
    const was = this.paused;
    this.paused = true;
    this.pending?.reject(named('AbortError'));
    this.pending = null;
    if (!was) for (const listener of this.listeners.pause) listener();
  }
  /** The system stopping it by itself (Android losing audio focus). */
  pauseBySystem(): void {
    this.pause();
  }
  /** Unloaded: removeAttribute('src') then load(). */
  unloaded = false;
  private srcRemoved = false;
  removeAttribute(_name: 'src'): void {
    this.srcRemoved = true;
  }
  /** Like a browser's: load() stops playback (a pending play rejects with AbortError) and leaves the element paused. */
  load(): void {
    this.paused = true;
    this.pending?.reject(named('AbortError'));
    this.pending = null;
    if (this.srcRemoved) this.unloaded = true;
  }
  /** The pending play() succeeding once the data has arrived. */
  finishLoading(): void {
    if (this.pending) this.queuePlaying();
    this.pending?.resolve();
    this.pending = null;
  }
}

/** The page's Media Session: the test presses its buttons the way the browser's media controls do. */
class FakeControls implements MediaControls {
  private state: 'none' | 'paused' | 'playing' = 'none';
  /** Every value written, in order. */
  readonly written: string[] = [];
  get playbackState(): 'none' | 'paused' | 'playing' {
    return this.state;
  }
  set playbackState(state: 'none' | 'paused' | 'playing') {
    this.state = state;
    this.written.push(state);
  }
  readonly handlers = new Map<string, () => void>();
  setActionHandler(action: string, handler: (() => void) | null): void {
    if (handler) this.handlers.set(action, handler);
    else this.handlers.delete(action);
  }
  press(action: 'play' | 'pause' | 'stop'): void {
    this.handlers.get(action)?.();
  }
}

/** `next`: how the next tracks created behave (a test can change it between them). */
function setup(
  stored: string | null = null,
  refuse: string | null = null,
  hold = false,
  /** Replaces the working storage (one that fails, or none). */
  storage?: MusicHost['storage'],
  /** The page loads hidden (a tab opened in the background). */
  startHidden = false,
) {
  const tracks: FakeTrack[] = [];
  const store = new Map<string, string>();
  if (stored !== null) store.set('sushi-go-party:music-muted', stored);
  const page = { hidden: startHidden };
  const next = { refuse };
  const controls = new FakeControls();
  const host: MusicHost = {
    createTrack: () => {
      const t = new FakeTrack();
      t.refuse = next.refuse;
      t.hold = hold;
      tracks.push(t);
      return t;
    },
    storage: storage !== undefined ? storage : { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) },
    hidden: () => page.hidden,
    mediaControls: controls,
  };
  return { music: new Music(host), tracks, store, page, next, controls };
}

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('background music', () => {
  it('waits for a gesture, then loops one track', async () => {
    const { music, tracks } = setup();
    music.sync();
    assert.equal(tracks.length, 0, 'nothing is downloaded or played before a gesture');
    music.unlock();
    await settle();
    assert.equal(tracks.length, 1);
    assert.deepEqual({ loop: tracks[0]!.loop, paused: tracks[0]!.paused }, { loop: true, paused: false });
    music.unlock();
    await settle();
    assert.equal(tracks[0]!.plays, 1, 'a playing track is not restarted');
  });

  it('follows music turned off and on again in another tab', async () => {
    const { music, tracks, store } = setup();
    music.unlock();
    await settle();
    store.set('sushi-go-party:music-muted', '1');
    music.adoptStored();
    assert.deepEqual({ muted: music.muted, paused: tracks[0]!.paused }, { muted: true, paused: true });
    store.set('sushi-go-party:music-muted', '0');
    music.adoptStored();
    await settle();
    assert.deepEqual({ muted: music.muted, paused: tracks.at(-1)!.paused }, { muted: false, paused: false });
  });

  it('keeps music off through hiding and showing the tab when storage cannot keep the choice', async () => {
    const fail = (): never => {
      throw named('SecurityError');
    };
    const full = new Map<string, string>();
    const cases: [string, MusicHost['storage']][] = [
      ['no storage', null],
      ['reads and writes refused', { getItem: fail, setItem: fail }],
      ['writes refused (quota)', { getItem: (k) => full.get(k) ?? null, setItem: fail }],
    ];
    for (const [name, storage] of cases) {
      const { music, tracks, page } = setup(null, null, false, storage);
      music.unlock();
      await settle();
      music.setMuted(true);
      page.hidden = true;
      music.sync();
      page.hidden = false;
      music.sync();
      music.unlock();
      await settle();
      assert.deepEqual({ muted: music.muted, tracks: tracks.length }, { muted: true, tracks: 1 }, name);
    }
  });

  it('follows the choice cleared in another tab (back to the default, on)', async () => {
    const { music, tracks, store } = setup('1');
    music.unlock();
    store.delete('sushi-go-party:music-muted');
    music.adoptStored();
    await settle();
    assert.deepEqual({ muted: music.muted, paused: tracks[0]?.paused }, { muted: false, paused: false });
  });

  it('stays quiet when first shown after music was turned off in another tab, before hearing of it', async () => {
    const { music, tracks, store, page } = setup(null, null, false, undefined, true);
    store.set('sushi-go-party:music-muted', '1');
    page.hidden = false;
    music.sync();
    music.unlock();
    await settle();
    assert.deepEqual({ muted: music.muted, tracks: tracks.length }, { muted: true, tracks: 0 });
  });

  it('stays quiet when shown again after music was turned off in another tab, before hearing of it', async () => {
    const { music, tracks, store, page } = setup();
    music.unlock();
    await settle();
    page.hidden = true;
    music.sync();
    store.set('sushi-go-party:music-muted', '1');
    page.hidden = false;
    music.sync();
    await settle();
    assert.deepEqual({ muted: music.muted, plays: tracks[0]!.plays, unloaded: tracks[0]!.unloaded }, { muted: true, plays: 1, unloaded: true });
    music.adoptStored();
    assert.equal(tracks.length, 1, 'the storage event arriving afterwards changes nothing');
  });

  it('remembers being turned off and never fetches the track while muted', async () => {
    const first = setup();
    first.music.unlock();
    first.music.setMuted(true);
    assert.equal(first.tracks[0]!.paused, true);
    assert.equal(first.store.get('sushi-go-party:music-muted'), '1');
    const next = setup('1');
    assert.equal(next.music.muted, true);
    next.music.unlock();
    assert.equal(next.tracks.length, 0);
    next.music.setMuted(false);
    await settle();
    assert.equal(next.tracks[0]!.paused, false);
    assert.equal(next.store.get('sushi-go-party:music-muted'), '0');
  });

  it('pauses in a hidden tab and resumes when shown again', () => {
    const { music, tracks, page } = setup();
    music.unlock();
    page.hidden = true;
    music.sync();
    assert.equal(tracks[0]!.paused, true);
    page.hidden = false;
    music.sync();
    assert.equal(tracks[0]!.paused, false);
  });

  it('plays when shown again after hiding the tab interrupted the first play', async () => {
    const { music, tracks, page } = setup(null, null, true);
    music.unlock();
    page.hidden = true;
    music.sync();
    await settle();
    tracks[0]!.hold = false;
    page.hidden = false;
    music.sync();
    await settle();
    assert.equal(tracks.length, 1);
    assert.equal(tracks[0]!.paused, false);
  });

  it('follows the media controls: a pause there holds it through clicks, until the tab is shown again', async () => {
    const { music, tracks, page, controls } = setup();
    music.unlock();
    await settle();
    controls.press('pause');
    music.unlock();
    music.sync();
    await settle();
    assert.equal(tracks[0]!.paused, true, 'clicks do not override the controls');
    page.hidden = true;
    music.sync();
    page.hidden = false;
    music.sync();
    await settle();
    assert.equal(tracks[0]!.paused, false, 'back on the tab (after a call, the system may send no Play)');
    controls.press('pause');
    controls.press('play');
    assert.equal(tracks[0]!.paused, false);
    controls.press('stop');
    assert.equal(tracks[0]!.paused, true);
    music.setMuted(true);
    music.setMuted(false);
    await settle();
    assert.equal(tracks.at(-1)!.paused, false, 'the toggle starts it again');
  });

  it('takes the media controls only once the first play has succeeded', async () => {
    const { music, tracks, controls } = setup(null, null, true);
    music.unlock();
    await settle();
    assert.equal(controls.handlers.size, 0, 'still loading');
    tracks[0]!.finishLoading();
    await settle();
    assert.equal(controls.handlers.size, 3);
    // Off and on again: the fresh element waits for its own first play too.
    music.setMuted(true);
    music.setMuted(false);
    music.unlock();
    await settle();
    assert.deepEqual({ tracks: tracks.length, handlers: controls.handlers.size }, { tracks: 2, handlers: 0 }, 'the fresh one still loading');
    tracks[1]!.finishLoading();
    await settle();
    assert.equal(controls.handlers.size, 3);
  });

  it('leaves the media controls alone for a start paused before the game heard it succeeded', async () => {
    const { music, tracks, controls, page } = setup(null, null, true);
    music.unlock();
    tracks[0]!.finishLoading();
    page.hidden = true;
    music.sync();
    await settle();
    assert.deepEqual({ paused: tracks[0]!.paused, handlers: controls.handlers.size }, { paused: true, handlers: 0 });
    page.hidden = false;
    music.sync();
    tracks[0]!.finishLoading();
    await settle();
    assert.equal(controls.handlers.size, 3, 'shown again, it plays and takes them');
  });

  it('keeps a pause from the media controls when the system resumes the track in a visible tab', async () => {
    const { music, tracks, controls } = setup();
    music.unlock();
    await settle();
    controls.press('pause');
    tracks[0]!.resumeBySystem();
    await settle();
    assert.equal(tracks[0]!.paused, true);
  });

  it('tells the media controls each change of state once', async () => {
    const { music, controls } = setup();
    music.unlock();
    await settle();
    controls.press('pause');
    for (let i = 0; i < 3; i++) music.unlock();
    await settle();
    assert.deepEqual(controls.written, ['playing', 'paused']);
  });

  it('tells the media controls whether the soundtrack plays', async () => {
    const { music, controls } = setup();
    music.unlock();
    await settle();
    assert.equal(controls.playbackState, 'playing');
    controls.press('pause');
    assert.equal(controls.playbackState, 'paused');
    controls.press('play');
    await settle();
    assert.equal(controls.playbackState, 'playing');
    music.setMuted(true);
    assert.equal(controls.playbackState, 'none');
  });

  it('keeps it paused on a second Pause (an explicit Pause never starts it)', async () => {
    const { music, tracks, controls } = setup();
    music.unlock();
    await settle();
    controls.press('pause');
    controls.press('pause');
    await settle();
    assert.equal(tracks[0]!.paused, true);
  });

  it('shows the media controls a stop and a start the system made', async () => {
    const { music, tracks, controls } = setup();
    music.unlock();
    await settle();
    tracks[0]!.pauseBySystem();
    assert.equal(controls.playbackState, 'paused');
    tracks[0]!.resumeBySystem();
    assert.equal(controls.playbackState, 'playing', 'and the start when it gives the audio back');
  });

  it('takes the media controls only while the soundtrack plays a part', async () => {
    const { music, controls } = setup();
    assert.equal(controls.handlers.size, 0, 'nothing before the music ever started');
    music.unlock();
    await settle();
    assert.deepEqual([...controls.handlers.keys()].sort(), ['pause', 'play', 'stop']);
    music.setMuted(true);
    assert.equal(controls.handlers.size, 0, 'music off: the controls go back to the browser');
    music.setMuted(false);
    await settle();
    assert.equal(controls.handlers.size, 3);
  });

  it('waits for the tab to be shown when the media controls press play while it is hidden', async () => {
    const { music, tracks, page, controls } = setup();
    music.unlock();
    await settle();
    controls.press('pause');
    page.hidden = true;
    music.sync();
    controls.press('play');
    await settle();
    assert.equal(tracks[0]!.paused, true, 'an automatic resume in the background stays silent');
    page.hidden = false;
    music.sync();
    await settle();
    assert.equal(tracks[0]!.paused, false);
  });

  it('pauses again when the system resumes it in a hidden tab', async () => {
    const { music, tracks, page } = setup();
    music.unlock();
    await settle();
    page.hidden = true;
    music.sync();
    tracks[0]!.resumeBySystem();
    assert.equal(tracks[0]!.paused, true);
  });

  it('lets the player go when music is turned off, so no media card is left behind', async () => {
    const { music, tracks, controls } = setup();
    music.unlock();
    await settle();
    music.setMuted(true);
    assert.deepEqual({ paused: tracks[0]!.paused, unloaded: tracks[0]!.unloaded, handlers: controls.handlers.size }, { paused: true, unloaded: true, handlers: 0 });
    music.setMuted(false);
    await settle();
    assert.equal(tracks.length, 2);
    assert.equal(tracks[1]!.paused, false);
  });

  it('fetches the track again after it failed to load, stopping the failed one', async () => {
    const { music, tracks } = setup(null, 'NotSupportedError');
    music.unlock();
    await settle();
    assert.equal(tracks.length, 1);
    music.unlock();
    await settle();
    assert.equal(tracks.length, 2, 'a fresh element, not the failed one');
    assert.equal(tracks[0]!.paused, true, 'the failed one is stopped, not left running');
  });

  it('leaves the media controls alone while the soundtrack cannot play', async () => {
    for (const refusal of ['NotSupportedError', 'NotAllowedError']) {
      const { music, controls } = setup(null, refusal);
      music.unlock();
      await settle();
      assert.equal(controls.handlers.size, 0, refusal);
    }
  });

  it('lets the media controls go when the file fails while playing, and retries on the next click', async () => {
    const { music, tracks, controls } = setup();
    music.unlock();
    await settle();
    assert.equal(controls.handlers.size, 3);
    tracks[0]!.failWhilePlaying();
    assert.equal(controls.handlers.size, 0, 'a headset pause now goes to the browser');
    music.unlock();
    await settle();
    assert.equal(tracks.length, 2);
    assert.equal(tracks[1]!.paused, false);
  });

  it('keeps an explicit pause through a failed file, until the toggle starts it again', async () => {
    const { music, tracks, controls } = setup();
    music.unlock();
    await settle();
    controls.press('pause');
    tracks[0]!.failWhilePlaying();
    music.unlock();
    await settle();
    assert.equal(tracks.length, 1, 'a click does not start it again');
    music.setMuted(true);
    music.setMuted(false);
    await settle();
    assert.equal(tracks.at(-1)!.paused, false);
  });

  it('fetches the track again when it failed after it began to play', async () => {
    const { music, tracks, page } = setup();
    music.unlock();
    await settle();
    tracks[0]!.error = new Error('MEDIA_ERR_NETWORK');
    page.hidden = true;
    music.sync();
    page.hidden = false;
    music.sync();
    await settle();
    assert.equal(tracks.length, 2);
    assert.equal(tracks[1]!.paused, false);
  });

  it('asks a fresh element to play on the next gesture when the browser refuses it after a failure', async () => {
    const { music, tracks, page, next } = setup();
    music.unlock();
    await settle();
    tracks[0]!.error = new Error('MEDIA_ERR_NETWORK');
    next.refuse = 'NotAllowedError';
    page.hidden = true;
    music.sync();
    page.hidden = false;
    music.sync();
    await settle();
    assert.equal(tracks[1]!.paused, true, 'the fresh element was refused');
    tracks[1]!.refuse = null;
    music.unlock();
    await settle();
    assert.equal(tracks.length, 2);
    assert.equal(tracks[1]!.paused, false);
  });

  it('keeps a start a newer click made when an older refused one is answered late', async () => {
    const { music, tracks, page } = setup(null, 'NotAllowedError');
    music.unlock();
    // The second click asks again before the first refusal arrives (Firefox answers play() asynchronously).
    tracks[0]!.refuse = null;
    music.unlock();
    await settle();
    page.hidden = true;
    music.sync();
    page.hidden = false;
    music.sync();
    await settle();
    assert.equal(tracks[0]!.paused, false, 'still allowed: shown again, it plays without another click');
  });

  it('plays when the first click of the visit is the toggle turning music on', async () => {
    const { music, tracks } = setup('1');
    music.setMuted(false);
    await settle();
    assert.deepEqual({ tracks: tracks.length, paused: tracks[0]?.paused }, { tracks: 1, paused: false });
  });

  it('asks the browser once when the toggle turns music on again', async () => {
    const { music, tracks, next } = setup();
    music.unlock();
    await settle();
    music.setMuted(true);
    next.refuse = 'NotAllowedError';
    music.setMuted(false);
    await settle();
    assert.deepEqual({ tracks: tracks.length, plays: tracks[1]!.plays }, { tracks: 2, plays: 1 });
  });

  it('asks again on the next gesture after the browser refused to play', async () => {
    const { music, tracks } = setup(null, 'NotAllowedError');
    music.unlock();
    await settle();
    assert.equal(tracks[0]!.paused, true);
    music.sync();
    assert.equal(tracks[0]!.plays, 1, 'no retry without a new gesture');
    tracks[0]!.refuse = null;
    music.unlock();
    await settle();
    assert.equal(tracks[0]!.paused, false);
  });

  it('gives the media controls back when the browser refuses a track that played before, and takes them again when it resumes it', async () => {
    const { music, tracks, controls, page } = setup();
    music.unlock();
    await settle();
    page.hidden = true;
    music.sync();
    tracks[0]!.refuse = 'NotAllowedError';
    page.hidden = false;
    music.sync();
    await settle();
    assert.equal(controls.handlers.size, 0, 'refused: the controls go back to the browser');
    tracks[0]!.refuse = null;
    tracks[0]!.resumeBySystem();
    assert.deepEqual({ handlers: controls.handlers.size, state: controls.playbackState }, { handlers: 3, state: 'playing' });
    controls.press('pause');
    music.unlock();
    await settle();
    assert.equal(tracks[0]!.paused, true, 'a pause from the controls holds through a click');
  });

  it('gives the media controls back only once a restart after a refused play is heard', async () => {
    const { music, tracks, controls, page } = setup();
    music.unlock();
    await settle();
    page.hidden = true;
    music.sync();
    tracks[0]!.refuse = 'NotAllowedError';
    page.hidden = false;
    music.sync();
    await settle();
    assert.equal(controls.handlers.size, 0);
    tracks[0]!.refuse = null;
    tracks[0]!.hold = true;
    music.unlock();
    await settle();
    assert.deepEqual({ paused: tracks[0]!.paused, handlers: controls.handlers.size }, { paused: false, handlers: 0 }, 'still buffering');
    tracks[0]!.finishLoading();
    await settle();
    assert.deepEqual({ handlers: controls.handlers.size, state: controls.playbackState }, { handlers: 3, state: 'playing' });
  });

  it('leaves the media controls alone for start events that arrive after the track paused again', async () => {
    const { music, tracks, controls, page } = setup();
    music.unlock();
    await settle();
    page.hidden = true;
    music.sync();
    tracks[0]!.refuse = 'NotAllowedError';
    page.hidden = false;
    music.sync();
    await settle();
    assert.equal(controls.handlers.size, 0);
    tracks[0]!.lateStartEvents();
    assert.equal(controls.handlers.size, 0);
  });

  it('stays stopped after the page goes away even if a refusal for its last start comes late', async () => {
    const { music, tracks, page } = setup();
    music.unlock();
    await settle();
    page.hidden = true;
    music.sync();
    tracks[0]!.refuse = 'NotAllowedError';
    page.hidden = false;
    music.sync();
    music.dispose();
    await settle();
    page.hidden = true;
    music.sync();
    page.hidden = false;
    music.sync();
    await settle();
    assert.equal(tracks.length, 1, 'no fresh track before a new click');
  });

  it('plays nothing after the page is hidden for good or cached, until a new click', async () => {
    const { music, tracks, page } = setup();
    music.unlock();
    await settle();
    page.hidden = true;
    music.sync();
    music.dispose();
    assert.equal(tracks[0]!.unloaded, true);
    page.hidden = false;
    music.sync();
    await settle();
    assert.equal(tracks.length, 1, 'restored from the back/forward cache: no play before a click');
  });

  it('asks on every plain click for the whole visit, except on the sound and music controls', () => {
    const page = new EventTarget();
    const calls = { unlock: 0, sync: 0 };
    const onToggle = new Set<Event>();
    startMusicOnGesture(page, { unlock: () => void calls.unlock++, sync: () => void calls.sync++ }, (e) => onToggle.has(e));
    page.dispatchEvent(new Event('click'));
    page.dispatchEvent(new Event('click'));
    const toggleClick = new Event('click');
    onToggle.add(toggleClick);
    page.dispatchEvent(toggleClick);
    page.dispatchEvent(Object.assign(new Event('click'), { ctrlKey: true }));
    page.dispatchEvent(Object.assign(new Event('click'), { button: 1 }));
    for (const key of ['metaKey', 'shiftKey', 'altKey']) page.dispatchEvent(Object.assign(new Event('click'), { [key]: true }));
    // Typing (Ctrl+V into the name field), moving focus, scrolling and swiping are no clicks.
    for (const type of ['keydown', 'pointerdown', 'pointerup', 'touchend']) page.dispatchEvent(new Event(type));
    page.dispatchEvent(new Event('visibilitychange'));
    assert.deepEqual(calls, { unlock: 2, sync: 1 });
  });
});
