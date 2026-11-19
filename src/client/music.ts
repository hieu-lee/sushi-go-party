/**
 * Background music: one looped lofi track ("Hot Spring Town" by Kistol), quiet under the table's sound effects. The file
 * itself is mastered that quiet (about -31 LUFS): iPhone Safari ignores a media element's volume.
 * Browsers only start audio after a gesture, so it begins on the first click (or tap, or Enter/Space on a button). The on/off choice is
 * remembered; a hidden tab pauses the track and showing it again resumes, so of the game's tabs in one window only the
 * one in view plays.
 */

export const MUSIC_SRC = '/audio/hot-spring-town.mp3';
export const MUSIC_STORAGE_KEY = 'sushi-go-party:music-muted';

/** The part of an `<audio>` element the music uses. */
export interface TrackLike {
  loop: boolean;
  readonly paused: boolean;
  /** Set once the file failed (network, decoding), even after it began to play. */
  readonly error: unknown;
  /**
   * `play` fires for every start, also one the browser makes itself (Android resuming after an audio interruption);
   * `pause` for every stop (also the system's, Android losing audio focus); `error` when the file fails, also after it
   * began to play.
   */
  addEventListener(type: 'play' | 'playing' | 'pause' | 'error', listener: () => void): void;
  play(): Promise<void>;
  pause(): void;
  /** With load(), unloads the file: the browser forgets the player (its media card and controls) and frees it. */
  removeAttribute(name: 'src'): void;
  load(): void;
}

/**
 * The page's Media Session: with handlers set, the browser's media controls, headset buttons and media keys ask the
 * game to play or pause instead of pausing the element behind its back.
 */
export interface MediaControls {
  setActionHandler(action: 'play' | 'pause' | 'stop', handler: (() => void) | null): void;
  /**
   * Said outright while the soundtrack has the controls, so the browser need not guess from all the page's audio (it
   * may still weigh other page audio, such as a voice chat stream).
   */
  playbackState: 'none' | 'paused' | 'playing';
}

export interface MusicHost {
  /** Creates the track (only once music is about to play, so a muted player never downloads it). */
  createTrack(): TrackLike;
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  hidden(): boolean;
  mediaControls: MediaControls | null;
}

export class Music {
  private track: TrackLike | null = null;
  private mutedFlag: boolean;
  /** A gesture asked for audio and the browser has not refused it since. */
  private unlocked = false;
  /** The browser has let a track play once (a later refusal, say of a fresh element, keeps asking on sync). */
  private allowedFlag = false;
  /** play() calls so far: a refusal of one a newer call replaced says nothing about that newer one. */
  private plays = 0;
  /**
   * Paused from the media controls: clicks do not resume it; the controls, the toggle, or coming back to the tab do (a
   * system interruption, a call on an iPhone, can send Pause with no Play after it, and hides the page meanwhile).
   */
  private held = false;
  /** The tab was hidden at the last sync, or when the page loaded (see sync). */
  private wasHidden: boolean;
  /** The stored choice as this tab last read or wrote it (see followStored). */
  private storedValue: string | null;
  /** The media-control handlers are set (see claimControls). */
  private controlsClaimed = false;

  constructor(private readonly host: MusicHost) {
    this.storedValue = this.readStored() ?? null;
    this.mutedFlag = this.storedValue === '1';
    this.wasHidden = host.hidden();
  }

  /** The stored choice ('1' off, else on), or undefined when storage cannot be read. */
  private readStored(): string | null | undefined {
    try {
      return this.host.storage?.getItem(MUSIC_STORAGE_KEY);
    } catch {
      return undefined;
    }
  }

  /** The choice changed in another tab of the game (its `storage` event): this one follows. */
  adoptStored(): void {
    if (this.followStored()) this.sync();
  }

  /**
   * Takes on the stored choice if another tab changed it since this one last read or wrote it; says whether this tab's
   * choice changed. Storage that cannot be read, or that this tab's own write never reached, changes nothing.
   */
  private followStored(): boolean {
    const value = this.readStored();
    if (value === undefined || value === this.storedValue) return false;
    this.storedValue = value;
    const muted = value === '1';
    if (muted === this.mutedFlag) return false;
    this.mutedFlag = muted;
    this.held = false;
    if (muted && this.track) this.drop(this.track);
    return true;
  }

  /**
   * The media controls (and headset buttons) belong to the soundtrack only once it is heard and while music is on:
   * otherwise they stay with whatever else the player is listening to (voice chat keeps the page audible).
   */
  private claimControls(claim: boolean): void {
    const controls = this.host.mediaControls;
    if (!controls || claim === this.controlsClaimed) return;
    this.controlsClaimed = claim;
    const hold = (held: boolean) => (): void => {
      this.held = held;
      this.sync();
    };
    controls.setActionHandler('play', claim ? hold(false) : null);
    controls.setActionHandler('pause', claim ? hold(true) : null);
    controls.setActionHandler('stop', claim ? hold(true) : null);
    // Claimed only from the playing listener, which shows the state next.
    if (!claim) controls.playbackState = 'none';
  }

  /** Tells the media controls whether the soundtrack plays, while it has them (see MediaControls.playbackState). */
  private showState(): void {
    const controls = this.host.mediaControls;
    if (!controls || !this.controlsClaimed) return;
    const state = this.track && !this.track.paused ? 'playing' : 'paused';
    // Written only when it changes: each write is a message to the browser, and every click syncs.
    if (controls.playbackState !== state) controls.playbackState = state;
  }

  get muted(): boolean {
    return this.mutedFlag;
  }

  /** Call from a user gesture (also the toggle's click): browsers only let audio start from one. */
  unlock(): void {
    this.unlocked = true;
    this.sync();
  }

  /** Call from the toggle's click, which also counts as the gesture that lets audio start (see unlock). */
  setMuted(muted: boolean): void {
    this.unlocked = true;
    this.mutedFlag = muted;
    this.held = false;
    // Music off lets the element go: a paused one would stay in the browser's media controls with a Play that the
    // game only undoes. Turning it on again fetches the file again (revalidated by its ETag).
    if (muted && this.track) this.drop(this.track);
    try {
      const value = muted ? '1' : '0';
      if (this.host.storage) {
        this.host.storage.setItem(MUSIC_STORAGE_KEY, value);
        this.storedValue = value;
      }
    } catch {
      /* Storage blocked: the choice lasts for this page only. */
    }
    this.sync();
  }

  /**
   * The page is going away, or into the back/forward cache (which the game reloads from): nothing plays again until a
   * new click, not even for the moment before that reload.
   */
  dispose(): void {
    this.unlocked = false;
    if (this.track) this.drop(this.track);
  }

  /**
   * Lets an element go (failed, or music off), unloaded, which also stops it: a playing one would be kept alive and
   * heard.
   */
  private drop(track: TrackLike): void {
    this.track = null;
    track.removeAttribute('src');
    track.load();
    // No soundtrack until a fresh element starts: the media controls go back to the browser meanwhile. A pause they made
    // still holds (the toggle starts it again).
    this.claimControls(false);
  }

  /** Music should play now: allowed by a gesture, on, not held, and the tab visible. */
  private wanted(): boolean {
    return this.unlocked && !this.mutedFlag && !this.held && !this.host.hidden();
  }

  /** Plays when wanted (see wanted); pauses otherwise. Call when the page's visibility changes. */
  sync(): void {
    const hidden = this.host.hidden();
    // Back on this tab: a hold the system may never lift gives way, and the choice is read again (a tab the browser froze
    // in the background may hear of a change made meanwhile only after it is shown).
    if (this.wasHidden && !hidden) {
      this.held = false;
      this.followStored();
    }
    this.wasHidden = hidden;
    if (!this.wanted()) {
      this.track?.pause();
      this.showState();
      return;
    }
    // A failed element never plays again: a fresh one fetches the file again.
    if (this.track?.error) this.drop(this.track);
    if (!this.track) {
      const track = this.host.createTrack();
      track.loop = true;
      // A start the game did not ask for (the system resuming after an interruption) waits like any other while music
      // is off, held or the tab hidden.
      track.addEventListener('play', () => {
        if (track !== this.track) return;
        if (!this.wanted()) track.pause();
      });
      // The soundtrack is heard (also after a start the browser made itself): only now do the media controls belong to
      // it. Not on play, which comes before playback begins. A playing event queued before a pause can still arrive
      // after it, so a paused track takes nothing. (A start not wanted is paused at once, by sync or the play listener:
      // paused covers it.)
      track.addEventListener('playing', () => {
        if (track !== this.track || track.paused) return;
        this.claimControls(true);
        this.showState();
      });
      // Starts and stops the game did not make (the system taking audio focus and giving it back) are shown to the
      // media controls as they are.
      track.addEventListener('pause', () => {
        if (track === this.track) this.showState();
      });
      // A file that failed while playing: let it go at once, and fetch it again on the next gesture or sync.
      track.addEventListener('error', () => {
        if (track === this.track) this.drop(track);
      });
      this.track = track;
    }
    if (!this.track.paused) return;
    const track = this.track;
    const play = ++this.plays;
    track.play().then(
      () => {
        // The media controls wait for the playing event.
        this.allowedFlag = true;
      },
      (error: unknown) => {
        const name = typeof error === 'object' && error !== null && 'name' in error ? error.name : '';
        // A pause (hidden tab, muted) interrupted it: the next sync plays again.
        if (name === 'AbortError') return;
        // That gesture did not count: the next one asks again (nothing plays meanwhile to hold the controls for).
        // (Only for the latest play() of the current element: a dropped one, music off or the page gone, says nothing.)
        if (name === 'NotAllowedError') {
          if (play !== this.plays || track !== this.track) return;
          this.unlocked = this.allowedFlag;
          this.claimControls(false);
        }
        // The file failed (network, decoding): a fresh element fetches it again on the next gesture or sync.
        else if (this.track === track) this.drop(track);
      },
    );
  }
}

function browserHost(): MusicHost {
  return {
    createTrack: () => new Audio(MUSIC_SRC),
    storage: (() => {
      try {
        return window.localStorage;
      } catch {
        return null;
      }
    })(),
    // No document outside a page (the Node test runner importing this module).
    hidden: () => typeof document !== 'undefined' && document.hidden,
    mediaControls: typeof navigator !== 'undefined' && 'mediaSession' in navigator ? navigator.mediaSession : null,
  };
}

export const music = new Music(browserHost());

/**
 * Starts the music on a click (a mouse click, a tap that is not a scroll, Enter or Space on a button: all gestures that
 * let audio play) and follows the tab's visibility. Typing, pasting, moving focus, scrolling and swiping do not ask for
 * sound. A fresh element after a failed file may need a gesture of its own, so every click asks (nothing happens while
 * the track already plays).
 */
export function startMusicOnGesture(
  target: EventTarget = document,
  player: Pick<Music, 'unlock' | 'sync'> = music,
  /** Clicks on the sound and music controls, which decide on their own (turning music off never starts it). */
  skip: (event: Event) => boolean = () => false,
): void {
  target.addEventListener(
    'click',
    (event) => {
      // A plain main-button click only: with a modifier (a macOS Ctrl-click opens the context menu, Cmd-, Shift- or
      // Alt-click a link in a new tab, window or download) or the middle button (older Safari sends it as a click), it
      // is a browser shortcut, no request for sound.
      const { button = 0, ctrlKey, metaKey, shiftKey, altKey } = event as Event & Partial<MouseEvent>;
      if (button !== 0 || ctrlKey || metaKey || shiftKey || altKey) return;
      if (!skip(event)) player.unlock();
    },
    { capture: true },
  );
  target.addEventListener('visibilitychange', () => player.sync());
}
