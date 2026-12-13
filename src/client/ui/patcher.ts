import type { DialogId } from "./primitives";

/**
 * One top-level piece of #ui. Its nodes stay from render to render while `key` is unchanged (normally the html
 * itself); the seat rail also lists its seats, so a peer update swaps only the seats that changed.
 */
export interface Region {
  html: string;
  key: string;
  seats?: { open: string; items: readonly string[] };
}

export const region = (html: string): Region => ({ html, key: html });

/** What #ui holds, region by region. A null key forces the region to be parsed again. */
interface ShownRegion extends Omit<Region, "key"> {
  key: string | null;
  nodes: ChildNode[];
  hasControls: boolean;
}

/** A region a patch keeps: its nodes, and the seats to swap in them when only seats changed (see planRegion). */
interface KeptRegion {
  nodes: ChildNode[];
  seats?: { rail: Element; items: readonly string[]; was: readonly string[] };
}

/** Scroll offsets by data-scroll-key, of the scroll areas a patch took out (see restoreScrolls). */
type Scrolls = Map<string, { top: number; left: number }>;

interface FocusSnapshot {
  fid: string;
  selection: [number, number] | null;
}

const FOCUSABLE =
  'button:not([disabled]),input:not([disabled]),select:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])';

const CONTROLS = "input, select, textarea";

function containsControls(nodes: readonly ChildNode[]): boolean {
  for (const node of nodes) {
    if (!(node instanceof Element)) continue;
    if (node.matches(CONTROLS) || node.querySelector(CONTROLS) !== null) return true;
  }
  return false;
}

function isControlPristine(el: Element): boolean {
  if (el instanceof HTMLSelectElement) {
    for (let i = 0; i < el.options.length; i += 1) {
      const o = el.options[i]!;
      if (o.selected !== o.defaultSelected) return false;
    }
    return true;
  }
  if (el instanceof HTMLInputElement) {
    return el.value === el.defaultValue && el.checked === el.defaultChecked;
  }
  if (el instanceof HTMLTextAreaElement) {
    return el.value === el.defaultValue;
  }
  return true;
}

/** A control the player changed differs from its markup, and a render has always reset it: so does a reparse. */
function pristine(nodes: readonly ChildNode[]): boolean {
  for (const node of nodes) {
    if (!(node instanceof Element)) continue;
    if (!isControlPristine(node)) return false;
    for (const el of node.querySelectorAll(CONTROLS)) {
      if (!isControlPristine(el)) return false;
    }
  }
  return true;
}

/**
 * What a patch does with one region: keeps its nodes (null: parses it again). Same rail and seat count: only the
 * seats whose markup changed are parsed and swapped in place.
 */
function planRegion(
  was: ShownRegion | undefined,
  want: Region,
): KeptRegion | null {
  if (!was || was.key === null || (was.hasControls && !pristine(was.nodes))) return null;
  if (was.key === want.key) return { nodes: was.nodes };
  const rail = was.nodes[0];
  const before = was.seats;
  const after = want.seats;
  if (
    !before ||
    !after ||
    was.nodes.length !== 1 ||
    !(rail instanceof Element) ||
    before.open !== after.open ||
    before.items.length !== after.items.length ||
    rail.children.length !== after.items.length
  )
    return null;
  return { nodes: was.nodes, seats: { rail, items: after.items, was: before.items } };
}

/** The scroll areas (data-scroll-key) in `node`, itself included. */
function scrollAreas(node: Element): HTMLElement[] {
  const inside = [...node.querySelectorAll<HTMLElement>("[data-scroll-key]")];
  return node instanceof HTMLElement && node.dataset.scrollKey !== undefined
    ? [node, ...inside]
    : inside;
}

export class DomPatcher {
  private shown: ShownRegion[] = [];
  private readonly parser = document.createElement("template");

  constructor(private readonly root: HTMLElement) {}

  /**
   * Brings #ui to the markup of `next`: the same DOM a full `innerHTML` of the joined html gives, but only regions (or
   * seats) whose key changed are parsed again. The others keep their nodes, with focus, scroll, hover and running
   * animations, and cost no new style, layout or paint. Returns the scroll offsets of the areas it took out.
   */
  patch(next: readonly Region[]): Scrolls {
    const tracked = this.shown.reduce((n, r) => n + r.nodes.length, 0);
    const reset =
      next.length !== this.shown.length ||
      this.root.childNodes.length !== tracked ||
      this.shown.some((r) => r.nodes.some((n) => n.parentNode !== this.root));
    const plan = next.map((want, i) => (reset ? null : planRegion(this.shown[i], want)));
    // Scroll offsets are read before the first write, and only of the areas about to go: reading one that stays would
    // lay out the previous render's changes on the spot (a click and a socket message often land before one frame),
    // which the frame then lays out again with this render's.
    const scrolls: Scrolls = new Map();
    const going = reset
      ? [this.root]
      : this.shown.flatMap((r, i) => (plan[i] ? [] : r.nodes));
    for (const node of going)
      if (node instanceof Element)
        for (const el of scrollAreas(node))
          scrolls.set(el.dataset.scrollKey ?? "", {
            top: el.scrollTop,
            left: el.scrollLeft,
          });
    if (reset) {
      this.root.replaceChildren();
      this.shown = [];
    }
    const out: ShownRegion[] = [];
    // Back to front: everything after the region in hand is final, so `ref` is where its nodes go.
    let ref: ChildNode | null = null;
    for (let i = next.length - 1; i >= 0; i -= 1) {
      const want = next[i]!;
      const kept = plan[i];
      let nodes: ChildNode[];
      let hasControls: boolean;
      if (kept) {
        nodes = kept.nodes;
        const prev = this.shown[i]!;
        if (kept.seats) {
          const addedControls = this.swapSeats(kept.seats);
          hasControls = addedControls || (prev.hasControls && containsControls(nodes));
        } else {
          hasControls = prev.hasControls;
        }
      } else {
        for (const node of this.shown[i]?.nodes ?? []) node.remove();
        nodes = this.parse(want.html);
        hasControls = containsControls(nodes);
        this.root.insertBefore(this.parser.content, ref);
      }
      out[i] = { ...want, nodes, hasControls };
      ref = nodes[0] ?? ref;
    }
    this.shown = out;
    return scrolls;
  }

  /**
   * Markup changed outside render, in place, from `from` to `to` (see showMusicChange): the cached key follows (patch
   * compares keys only), so the next render keeps those nodes. Says whether every region holding `el` had that markup.
   */
  rekey(el: Element, from: string, to: string): boolean {
    let all = true;
    for (const r of this.shown) {
      if (!r.nodes.some((n) => n.contains(el))) continue;
      if (r.key === null || !r.key.includes(from)) {
        all = false;
        continue;
      }
      r.key = r.key.split(from).join(to);
      if (!r.hasControls && containsControls([el])) r.hasControls = true;
    }
    return all;
  }

  /** The DOM changed outside render (see the more-panel's outside click): the region holding `el` is parsed again. */
  stale(el: Element): void {
    for (const r of this.shown)
      if (r.nodes.some((n) => n.contains(el))) r.key = null;
  }

  /**
   * Scroll areas marked data-scroll-key (the lobby's columns, the menu planner's body and set menus, the seat rail)
   * that a patch parsed again start where the old ones were: they would otherwise jump back to the start on every pick
   * or join.
   */
  restoreScrolls(before: Scrolls): void {
    if (before.size === 0) return;
    for (const el of this.root.querySelectorAll<HTMLElement>("[data-scroll-key]")) {
      const was = before.get(el.dataset.scrollKey ?? "");
      if (!was) continue;
      el.scrollTop = was.top;
      el.scrollLeft = was.left;
    }
  }

  /** Parses into `this.parser.content`, ready to be moved into #ui. */
  private parse(html: string): ChildNode[] {
    this.parser.innerHTML = html;
    return [...this.parser.content.childNodes];
  }

  private swapSeats({
    rail,
    items,
    was,
  }: NonNullable<KeptRegion["seats"]>): boolean {
    const seats = [...rail.children];
    let addedControls = false;
    items.forEach((item, s) => {
      if (item === was[s]) return;
      const nodes = this.parse(item);
      if (!addedControls && containsControls(nodes)) addedControls = true;
      seats[s]!.replaceWith(this.parser.content);
    });
    return addedControls;
  }
}

/** Finds "the same control" in the next render: a selector for its action and key, or its id. */
export function fidOf(el: HTMLElement): string {
  const { action, key } = el.dataset;
  if (action === undefined) return el.id ? `#${CSS.escape(el.id)}` : "";
  return `[data-action="${CSS.escape(action)}"]${key === undefined ? ":not([data-key])" : `[data-key="${CSS.escape(key)}"]`}`;
}

export function captureFocus(root: HTMLElement): FocusSnapshot | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !root.contains(active)) return null;
  const fid = fidOf(active);
  if (!fid) return null;
  const selection: [number, number] | null =
    active instanceof HTMLInputElement &&
    active.selectionStart !== null &&
    active.selectionEnd !== null
      ? [active.selectionStart, active.selectionEnd]
      : null;
  return { fid, selection };
}

function findByFid(root: ParentNode, fid: string): HTMLElement | null {
  const found = root.querySelector(fid);
  return found instanceof HTMLElement ? found : null;
}

function firstFocusIn(dialog: HTMLElement): HTMLElement | null {
  const preferred = dialog.querySelector("[data-autofocus]");
  if (preferred instanceof HTMLElement && !preferred.matches(":disabled"))
    return preferred;
  const first = dialog.querySelector(FOCUSABLE);
  const heading = dialog.querySelector("h2");
  return first instanceof HTMLElement
    ? first
    : heading instanceof HTMLElement
      ? heading
      : null;
}

/** The parts of a choice dialog that scroll: the dialog and its list of asks. */
export function choiceScrollers(dialog: HTMLElement): HTMLElement[] {
  return [dialog, ...dialog.querySelectorAll<HTMLElement>(".scroll-content")];
}

/** Keeps Tab inside an open dialog, including Shift+Tab from its focused title (tabindex -1). */
export function trapTab(dialog: HTMLElement, event: KeyboardEvent): void {
  const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)];
  const first = items[0];
  const last = items[items.length - 1];
  // Nothing to tab to (every control disabled while a request settles): focus stays in, or returns to, the dialog.
  if (!first || !last) {
    event.preventDefault();
    if (!dialog.contains(document.activeElement))
      dialog.querySelector<HTMLElement>("h2")?.focus();
    return;
  }
  // A control in the menu's pinned header is always in view: focusing it must not scroll the dishes back to the top
  // (the header's own place in the scroll is the top, and scroll-padding-top would bring it there).
  const focusIn = (el: HTMLElement): void =>
    el.focus({
      preventScroll: el.closest(".paper-menu[data-head-fixed] header") !== null,
    });
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !dialog.contains(active)) {
    event.preventDefault();
    focusIn(first);
  } else if (event.shiftKey && (active === first || !items.includes(active))) {
    event.preventDefault();
    focusIn(last);
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    focusIn(first);
  }
}

export interface ChoiceFocusState {
  fid: string;
  choice: string;
  scrolls: number[];
}

interface RestoreFocusParams {
  dialog: DialogId | null;
  wasOpen: DialogId | null;
  focus: FocusSnapshot | null;
  choiceChanged: boolean;
  currentChoice: string | null;
  inLobby: boolean;
  moreOpen: boolean;
  focusAfterReveal: boolean;
  seatScroll: number | null;
  seatRail: Element | null;
  morePanelBefore: Element | null;
  choiceFocus: ChoiceFocusState | null;
  clearChoiceFocus: () => void;
  onDialogOpenedFromNone: () => void;
  onDialogFocusReturned: (fid: string) => void;
}

/**
 * Tracks return-focus across renders: dialogs trap focus, closing returns it to the opener, End-game cancelled over a
 * pending choice returns to its control and scroll offsets, and non-dialog renders keep the active control and text
 * selection in place.
 */
export class FocusRestorer {
  private returnFocusFid: string | null = null;

  constructor(private readonly root: HTMLElement) {}

  restore(params: RestoreFocusParams): boolean {
    const {
      dialog,
      wasOpen,
      focus,
      choiceChanged,
      currentChoice,
      inLobby,
      moreOpen,
      focusAfterReveal,
      seatScroll,
      seatRail,
      morePanelBefore,
      choiceFocus,
    } = params;
    const dialogEl = this.root.querySelector("[role=dialog]");
    if (dialog && dialogEl instanceof HTMLElement) {
      if (wasOpen !== dialog) {
        if (wasOpen === null) {
          this.returnFocusFid = focus?.fid ?? null;
          params.onDialogOpenedFromNone();
        }
        // End game opened from a pending choice: cancelling it lands back on the control it was opened from.
        // Only into the same choice: a new one that arrived meanwhile starts at its heading, as every choice does.
        const same =
          wasOpen === "end" &&
          dialog === "choice" &&
          currentChoice !== null &&
          choiceFocus?.choice === currentChoice;
        // A disabled opener (End game while the link is down) cannot hold focus: the choice starts at its heading then.
        const opener = same && choiceFocus ? findByFid(dialogEl, choiceFocus.fid) : null;
        const resume = opener && !opener.matches(":disabled") ? opener : null;
        const savedScrolls = choiceFocus?.scrolls ?? [];
        if (wasOpen === "end") params.clearChoiceFocus();
        // Back to the same choice: its scroll and the button it was left from. If that button is gone (no longer host)
        // it starts over at its visible heading.
        if (resume) {
          choiceScrollers(dialogEl).forEach(
            (el, i) => (el.scrollTop = savedScrolls[i] ?? 0),
          );
          // The saved offsets come first; focus still scrolls the button into view if they no longer show it (the
          // screen turned meanwhile).
          resume.focus();
        } else firstFocusIn(dialogEl)?.focus({ preventScroll: true });
      } else if (focus) {
        // A control that became disabled (End game while the link is down) cannot hold focus, and a new pending choice
        // (a second Takeout Box with the same dishes) starts at its heading like any other.
        const again = choiceChanged ? null : findByFid(dialogEl, focus.fid);
        // The control stays where it was (still focused when the patch kept it: a focus call would only recompute
        // styles on the spot); a fallback (its heading) is brought into view, as the old control may have been
        // scrolled far down.
        if (again && !again.matches(":disabled")) {
          if (again !== document.activeElement)
            again.focus({ preventScroll: true });
        } else firstFocusIn(dialogEl)?.focus();
      } else firstFocusIn(dialogEl)?.focus({ preventScroll: true });
    } else if (wasOpen !== null) {
      const back = this.returnFocusFid
        ? findByFid(this.root, this.returnFocusFid)
        : null;
      back?.focus({ preventScroll: true });
      if (back && document.activeElement === back)
        params.onDialogFocusReturned(this.returnFocusFid ?? "");
      this.returnFocusFid = null;
    } else if (focus) {
      const again = findByFid(this.root, focus.fid);
      if (again) {
        // Still focused when the patch kept it: a focus call would only recompute styles on the spot.
        if (again !== document.activeElement)
          again.focus({ preventScroll: true });
        if (focus.selection && again instanceof HTMLInputElement)
          again.setSelectionRange(focus.selection[0], focus.selection[1]);
        // A rebuilt Table options can push the row out of its scrolled panel (End game appears after a host change);
        // a panel that was only reused keeps the player's own scrolling.
        const panel = again.closest("#more-panel");
        if (panel && panel !== morePanelBefore)
          again.scrollIntoView({ block: "nearest" });
      }
    }
    // The focused control (or a dialog that just closed, and its opener) went with the game the host ended: land in the
    // lobby, not on the body.
    const lobbyEl =
      (focus || wasOpen !== null) &&
      inLobby &&
      !dialog &&
      document.activeElement === document.body
        ? this.root.querySelector<HTMLElement>(".lobby")
        : null;
    // Scrolled into view: a long roster can push the first control below a short screen.
    if (lobbyEl) firstFocusIn(lobbyEl)?.focus();
    // An item of the open Table options went away (End game, once the seat is no longer host): stay in the panel.
    else if (
      focus &&
      moreOpen &&
      !dialog &&
      document.activeElement === document.body
    )
      this.root.querySelector<HTMLElement>("#more-panel button")?.focus();
    let clearedRevealFocus = false;
    if (focusAfterReveal) {
      clearedRevealFocus = true;
      const first = this.root.querySelector(".a11y-hand button");
      if (first instanceof HTMLElement) first.focus({ preventScroll: true });
    }
    // Restored focus during a peer update must not undo an intentional pan away from that seat.
    if (
      wasOpen === dialog &&
      seatScroll !== null &&
      seatRail?.contains(document.activeElement)
    )
      seatRail.scrollLeft = seatScroll;
    return clearedRevealFocus;
  }
}

export function revealControlFocus(event: FocusEvent): void {
  if (
    event.target instanceof HTMLElement &&
    event.target.matches(".seatbar .seat, .buddy-grid input:focus-visible, .a11y-hand button")
  )
    event.target.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function revealSelectedAvatar(root: HTMLElement): void {
  const picker = root.querySelector<HTMLElement>(".buddy-grid");
  if (!picker || picker.scrollWidth <= picker.clientWidth) return;
  const selected = picker.querySelector("input:checked");
  if (!selected) return;
  const frame = picker.getBoundingClientRect();
  const tile = selected.getBoundingClientRect();
  const left = tile.left - frame.left - 4;
  const right = tile.right - frame.right + 4;
  if (left < 0) picker.scrollLeft += left;
  else if (right > 0) picker.scrollLeft += right;
}
