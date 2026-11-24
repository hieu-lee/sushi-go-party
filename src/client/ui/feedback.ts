import { sfx } from "../audio/sfx";
import { RequestError } from "../net/connection";

/** The toast for a refused Shift relock; looking around again, or leaving the table, takes it away. */
export const CLICK_TO_LOOK = "Click the table to look around.";
/** Photo mode's own (the game's look controller takes CLICK_TO_LOOK away on every render without a game). */
export const CLICK_TO_LOOK_AROUND = "Click to look around.";

export function errorMessage(error: unknown): string {
  if (error instanceof RequestError)
    // The generic refusal of a request based on an outdated view; a specific stale answer (a leave) says what changed.
    return error.code === "stale" && error.message === "The table changed. Try again."
      ? "The table just moved on. Try again."
      : error.message;
  return error instanceof Error ? error.message : "Something went wrong.";
}

export class FeedbackController {
  private toastTimer: number | undefined;
  /** The toast on screen is about the game (a reveal, a game request's failure): the end of the game takes it away. */
  private toastAboutGame = false;
  /** Announcements about the game on their way to the live region, so the end of a game can drop them. */
  private readonly announcingGame = new Set<number>();
  /** The live region currently holds a game announcement. */
  private announcedGame = false;
  /** The announcement whose text the live region holds (see announce). */
  private announcer: object | null = null;

  constructor(
    private readonly toastEl: HTMLElement,
    private readonly announcerEl: HTMLElement,
  ) {}

  toast(
    message: string,
    kind: "info" | "error" = "info",
    aboutGame = false,
  ): void {
    this.toastAboutGame = aboutGame;
    if (kind === "error") sfx.play("error");
    this.toastEl.textContent = message;
    this.toastEl.className = `toast show${kind === "error" ? " error" : ""}`;
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(
      () => (this.toastEl.className = "toast"),
      kind === "error" ? 5200 : 3200,
    );
  }

  isToastShowing(): boolean {
    return this.toastEl.classList.contains("show");
  }

  dropClickToLook(): void {
    this.dropToast(CLICK_TO_LOOK);
  }

  /** Takes the toast away if it is showing exactly `message`. */
  dropToast(message: string): void {
    if (this.toastEl.textContent !== message) return;
    window.clearTimeout(this.toastTimer);
    this.toastEl.className = "toast";
    this.toastEl.textContent = "";
    this.toastAboutGame = false;
  }

  clearGameToast(): void {
    if (!this.toastAboutGame) return;
    window.clearTimeout(this.toastTimer);
    this.toastEl.className = "toast";
    this.toastEl.textContent = "";
    this.toastAboutGame = false;
  }

  /**
   * `aboutGame`: game feedback (a reveal, a selection), dropped if the game ends first; others always arrive.
   * Returns a withdrawal: the message is dropped if still on its way, and cleared if it is the one in the region.
   */
  announce(message: string, aboutGame = false): () => void {
    this.announcerEl.textContent = "";
    const mine = {};
    const timer = window.setTimeout(() => {
      this.announcingGame.delete(timer);
      this.announcerEl.textContent = message;
      this.announcedGame = aboutGame;
      this.announcer = mine;
    }, 30);
    if (aboutGame) this.announcingGame.add(timer);
    return () => {
      window.clearTimeout(timer);
      this.announcingGame.delete(timer);
      // Only this announcement's own text: a later one with the same words belongs to someone else.
      if (this.announcer === mine) {
        this.announcer = null;
        this.announcerEl.textContent = "";
      }
    };
  }

  /**
   * Game announcements on their way are dropped, and one already in the region is cleared; others (microphone, sound)
   * stay.
   */
  dropGameAnnouncements(): void {
    for (const timer of this.announcingGame) window.clearTimeout(timer);
    this.announcingGame.clear();
    if (this.announcedGame) this.announcerEl.textContent = "";
    this.announcedGame = false;
  }

  dispose(): void {
    window.clearTimeout(this.toastTimer);
    this.toastTimer = undefined;
    for (const timer of this.announcingGame) window.clearTimeout(timer);
    this.announcingGame.clear();
  }
}
