import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_MENU } from "../../game/catalog";
import type { GameView, PlayedCard, PublicPlayer } from "../../game/types";
import type { RoomView } from "../../shared/protocol";
import {
  canEndGame,
  cardLabel,
  choiceIdentity,
  choiceKeyOf,
  copyTargets,
  emptyWasabiExists,
  eventText,
  leavePromise,
  playedLabel,
} from "./game-view";
import type { RoomConnection } from "../net/connection";
import type { SushiScene } from "../scene/scene";
import { FeedbackController } from "./feedback";
import { LookController } from "./look-controller";
import { DomPatcher, FocusRestorer, captureFocus, region } from "./patcher";
import { ICON_PATHS, button, escape, icon, type IconName } from "./primitives";
import { createUiState, resetLocalGameState, toggleDish, toggleIn, validCode } from "./state";
import { activeDialog, dialogCue } from "./views/dialogs";

function makePlayer(overrides: Partial<PublicPlayer> = {}): PublicPlayer {
  return {
    id: "p1",
    name: "Mina",
    score: 0,
    played: [],
    desserts: [],
    ready: false,
    handCount: 8,
    ...overrides,
  };
}

function makeGame(overrides: Partial<GameView> = {}): GameView {
  return {
    phase: "draft",
    round: 1,
    totalRounds: 3,
    turn: 1,
    menu: structuredClone(DEFAULT_MENU),
    players: [makePlayer({ id: "p1", name: "Mina" }), makePlayer({ id: "p2", name: "Ken" })],
    hand: [],
    myPick: null,
    bonuses: { chopsticks: [], spoon: [] },
    calls: [],
    choice: null,
    waitingFor: null,
    lastReveal: null,
    roundScores: [],
    dessertScores: null,
    winners: [],
    deckCount: 40,
    ...overrides,
  };
}

function makeRoom(game: GameView | null = null, overrides: Partial<RoomView> = {}): RoomView {
  return {
    code: "ABCDE",
    revision: 1,
    hostId: "p1",
    selfId: "p1",
    menu: structuredClone(DEFAULT_MENU),
    players: [
      { id: "p1", name: "Mina", avatar: "nigiri", connected: true, look: { yaw: 0, pitch: 0 } },
      { id: "p2", name: "Ken", avatar: "maki", connected: true, look: { yaw: 0, pitch: 0 } },
    ],
    game,
    endedBy: null,
    ...overrides,
  };
}

/**
 * Minimal browser DOM harness for exercising DomPatcher and FocusRestorer in Node tests without external deps.
 */
function withFakeDom<T>(fn: (env: { root: HTMLElement; document: { activeElement: unknown; body: unknown } }) => T): T {
  const saved = {
    document: globalThis.document,
    Element: globalThis.Element,
    HTMLElement: globalThis.HTMLElement,
    HTMLInputElement: globalThis.HTMLInputElement,
    HTMLSelectElement: globalThis.HTMLSelectElement,
    HTMLTextAreaElement: globalThis.HTMLTextAreaElement,
    CSS: globalThis.CSS,
  };

  class FakeNode {
    parentNode: FakeNode | null = null;
    childNodes: FakeNode[] = [];
    get children(): FakeElement[] {
      return this.childNodes.filter((n): n is FakeElement => n instanceof FakeElement);
    }
    contains(other: unknown): boolean {
      let cur = other as FakeNode | null;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    appendChild(node: FakeNode): FakeNode {
      return this.insertBefore(node, null);
    }
    insertBefore(node: FakeNode, ref: FakeNode | null): FakeNode {
      if (node instanceof FakeFragment) {
        for (const child of [...node.childNodes]) this.insertBefore(child, ref);
        return node;
      }
      if (node.parentNode) node.remove();
      node.parentNode = this;
      const idx = ref ? this.childNodes.indexOf(ref) : -1;
      if (idx === -1) this.childNodes.push(node);
      else this.childNodes.splice(idx, 0, node);
      return node;
    }
    remove(): void {
      if (!this.parentNode) return;
      if (this.contains(fakeDoc.activeElement)) fakeDoc.activeElement = body;
      const idx = this.parentNode.childNodes.indexOf(this);
      if (idx !== -1) this.parentNode.childNodes.splice(idx, 1);
      this.parentNode = null;
    }
    replaceChildren(...nodes: FakeNode[]): void {
      for (const child of [...this.childNodes]) child.remove();
      for (const n of nodes) this.appendChild(n);
    }
    replaceWith(node: FakeNode): void {
      const parent = this.parentNode;
      if (!parent) return;
      parent.insertBefore(node, this);
      this.remove();
    }
  }

  class FakeFragment extends FakeNode {}

  class FakeElement extends FakeNode {
    readonly tagName: string;
    readonly attrs = new Map<string, string>();
    readonly dataset: Record<string, string> = {};
    scrollTop = 0;
    scrollLeft = 0;
    textContent = "";
    constructor(tag: string) {
      super();
      this.tagName = tag.toUpperCase();
    }
    get id(): string {
      return this.attrs.get("id") ?? "";
    }
    get className(): string {
      return this.attrs.get("class") ?? "";
    }
    setAttribute(name: string, value: string): void {
      this.attrs.set(name, value);
      if (name.startsWith("data-")) {
        const camel = name.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
        this.dataset[camel] = value;
      }
    }
    getAttribute(name: string): string | null {
      return this.attrs.get(name) ?? null;
    }
    hasAttribute(name: string): boolean {
      return this.attrs.has(name);
    }
    matches(selector: string): boolean {
      return selector.split(",").some((part) => matchSimple(this, part.trim()));
    }
    closest(selector: string): FakeElement | null {
      let cur: FakeNode | null = this;
      while (cur) {
        if (cur instanceof FakeElement && cur.matches(selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    querySelectorAll(selector: string): FakeElement[] {
      const out: FakeElement[] = [];
      const walk = (n: FakeNode): void => {
        for (const c of n.childNodes) {
          if (c instanceof FakeElement) {
            if (c.matches(selector)) out.push(c);
            walk(c);
          }
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector: string): FakeElement | null {
      return this.querySelectorAll(selector)[0] ?? null;
    }
    focus(): void {
      fakeDoc.activeElement = this;
    }
    scrollIntoView(): void {}
  }

  class FakeHTMLElement extends FakeElement {}
  class FakeInputElement extends FakeHTMLElement {
    value = "";
    defaultValue = "";
    checked = false;
    defaultChecked = false;
    selectionStart: number | null = null;
    selectionEnd: number | null = null;
    setSelectionRange(start: number, end: number): void {
      this.selectionStart = start;
      this.selectionEnd = end;
    }
  }
  class FakeSelectElement extends FakeHTMLElement {
    options: { selected: boolean; defaultSelected: boolean }[] = [];
  }
  class FakeTextAreaElement extends FakeHTMLElement {
    value = "";
    defaultValue = "";
  }

  function matchSimple(el: FakeElement, sel: string): boolean {
    if (sel.includes(" ")) {
      const parts = sel.split(/\s+/);
      const tail = parts[parts.length - 1]!;
      if (!matchSimple(el, tail)) return false;
      let cur = el.parentNode;
      let idx = parts.length - 2;
      while (cur && idx >= 0) {
        if (cur instanceof FakeElement && matchSimple(cur, parts[idx]!)) idx -= 1;
        cur = cur.parentNode;
      }
      return idx < 0;
    }
    let rest = sel;
    const tagMatch = /^[a-zA-Z0-9]+/.exec(rest);
    if (tagMatch) {
      if (el.tagName !== tagMatch[0].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    while (rest.length > 0) {
      if (rest.startsWith("#")) {
        const m = /^#([^\s.[:]+)/.exec(rest)!;
        if (el.id !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest.startsWith(".")) {
        const m = /^\.([^\s.[:]+)/.exec(rest)!;
        if (!el.className.split(/\s+/).includes(m[1]!)) return false;
        rest = rest.slice(m[0].length);
      } else if (rest.startsWith(":not(")) {
        const end = rest.indexOf(")");
        const inner = rest.slice(5, end);
        if (matchSimple(el, inner)) return false;
        rest = rest.slice(end + 1);
      } else if (rest.startsWith(":disabled")) {
        if (!el.hasAttribute("disabled")) return false;
        rest = rest.slice(":disabled".length);
      } else if (rest.startsWith("[")) {
        const m = /^\[([^=\]]+)(?:=(?:"([^"]*)"|([^\]]+)))?\]/.exec(rest);
        if (!m) return false;
        const val = el.getAttribute(m[1]!);
        const expected = m[2] ?? m[3];
        if (expected === undefined ? val === null : val !== expected) return false;
        rest = rest.slice(m[0].length);
      } else {
        return false;
      }
    }
    return true;
  }

  function parseHtml(html: string): FakeFragment {
    const frag = new FakeFragment();
    const stack: FakeNode[] = [frag];
    const tokenRe = /<(\/?)([a-zA-Z0-9]+)([^>]*)>|([^<]+)/g;
    for (const m of html.matchAll(tokenRe)) {
      if (m[4]) {
        const top = stack[stack.length - 1];
        if (top instanceof FakeElement) top.textContent += m[4];
        continue;
      }
      const closing = m[1] === "/";
      const tag = m[2]!.toLowerCase();
      if (closing) {
        if (stack.length > 1) stack.pop();
        continue;
      }
      const el =
        tag === "input"
          ? new FakeInputElement(tag)
          : tag === "select"
            ? new FakeSelectElement(tag)
            : tag === "textarea"
              ? new FakeTextAreaElement(tag)
              : new FakeHTMLElement(tag);
      for (const a of (m[3] ?? "").matchAll(/([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g)) {
        el.setAttribute(a[1]!, a[2] ?? "");
        if (el instanceof FakeInputElement && a[1] === "value") el.value = el.defaultValue = a[2] ?? "";
      }
      stack[stack.length - 1]!.appendChild(el);
      if (tag !== "input" && tag !== "img" && tag !== "br" && !m[3]!.trimEnd().endsWith("/")) stack.push(el);
    }
    return frag;
  }

  const body = new FakeHTMLElement("body");
  const root = new FakeHTMLElement("div");
  body.appendChild(root);

  const fakeDoc = {
    body,
    activeElement: body as unknown,
    createElement(tag: string) {
      if (tag === "template") {
        let content = new FakeFragment();
        return {
          get content() {
            return content;
          },
          set innerHTML(html: string) {
            content = parseHtml(html);
          },
        };
      }
      return new FakeHTMLElement(tag);
    },
  };

  Object.assign(globalThis, {
    document: fakeDoc,
    Element: FakeElement,
    HTMLElement: FakeHTMLElement,
    HTMLInputElement: FakeInputElement,
    HTMLSelectElement: FakeSelectElement,
    HTMLTextAreaElement: FakeTextAreaElement,
    CSS: { escape: (v: string) => v },
  });

  try {
    return fn({ root: root as unknown as HTMLElement, document: fakeDoc });
  } finally {
    Object.assign(globalThis, saved);
  }
}

describe("ui primitives", () => {
  it("escapes HTML special characters and handles nullish inputs safely", () => {
    assert.equal(escape(`<script>"&'</script>`), "&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;");
    assert.equal(escape(null), "");
    assert.equal(escape(undefined), "");
  });

  it("renders every typed IconName as an accessible aria-hidden SVG", () => {
    for (const name of Object.keys(ICON_PATHS) as IconName[]) {
      const svg = icon(name);
      assert.match(svg, /^<svg viewBox="0 0 24 24" aria-hidden="true">.*<\/svg>$/);
    }
  });

  it("renders typed action buttons with escaped labels, keys, and keyboard shortcuts", () => {
    const html = button({
      action: "toggle-chopsticks",
      key: 'id"1',
      label: "Chopsticks <1>",
      pressed: true,
      shortcut: "H",
    });
    assert.match(html, /data-action="toggle-chopsticks"/);
    assert.match(html, /data-key="id&quot;1"/);
    assert.match(html, /aria-label="Chopsticks &lt;1&gt;"/);
    assert.match(html, /aria-pressed="true"/);
    assert.match(html, /aria-keyshortcuts="H"/);
  });
});

describe("ui state helpers", () => {
  it("validates table codes against the room code alphabet and length", () => {
    assert.equal(validCode("ABCDE"), true);
    assert.equal(validCode("AB"), false);
    assert.equal(validCode("00000"), false); // 0 is excluded from ROOM_CODE_ALPHABET
    assert.equal(validCode("abcde"), false);
  });

  it("toggles values in lists and enforces appetizer (3) and special (2) caps in custom menu drafts", () => {
    assert.deepEqual(toggleIn(["a", "b"], "b"), ["a"]);
    assert.deepEqual(toggleIn(["a"], "b"), ["a", "b"]);

    const ui = createUiState();
    ui.customDraft = structuredClone(DEFAULT_MENU);
    ui.customDraft.appetizers = ["tempura", "sashimi", "dumpling"];
    toggleDish(ui.customDraft, "appetizer", "eel");
    assert.deepEqual(ui.customDraft.appetizers, ["sashimi", "dumpling", "eel"]);

    ui.customDraft.specials = ["wasabi", "tea"];
    toggleDish(ui.customDraft, "special", "spoon");
    assert.deepEqual(ui.customDraft.specials, ["tea", "spoon"]);
  });

  it("preserves table-level dialogs when resetting a seated game, and closes everything when leaving", () => {
    const ui = createUiState();
    ui.menuOpen = true;
    ui.voiceAsk = true;
    ui.leaveAsk = true;
    ui.moreOpen = true;
    ui.inspectedPlayer = "p2";
    ui.customOpen = true;
    ui.scoresOpen = true;
    ui.endAsk = { code: "ABCDE", revision: 4 };
    ui.selected = "c1";
    ui.choiceSel = ["c2"];

    let clearedTimer = 0;
    resetLocalGameState(ui, true, () => {
      clearedTimer += 1;
    });
    assert.equal(clearedTimer, 0);
    assert.equal(ui.menuOpen, true);
    assert.equal(ui.voiceAsk, true);
    assert.equal(ui.leaveAsk, true);
    assert.equal(ui.moreOpen, true);
    assert.equal(ui.inspectedPlayer, null);
    assert.equal(ui.endAsk, null);
    assert.equal(ui.selected, null);
    assert.deepEqual(ui.choiceSel, []);

    resetLocalGameState(ui, false, () => {
      clearedTimer += 1;
    });
    assert.equal(clearedTimer, 1);
    assert.equal(ui.menuOpen, false);
    assert.equal(ui.voiceAsk, false);
    assert.equal(ui.leaveAsk, false);
    assert.equal(ui.moreOpen, false);
  });
});

describe("game-view derivations", () => {
  it("distinguishes face-down boxes, special-order copies, and nigiri on wasabi", () => {
    const wasabiCard: PlayedCard = {
      id: "w1",
      type: "wasabi",
      as: { type: "wasabi" },
      flipped: false,
      turn: 1,
    };
    const salmonOnWasabi: PlayedCard = {
      id: "n1",
      type: "nigiri",
      variant: 2,
      as: { type: "nigiri", variant: 2 },
      flipped: false,
      onWasabi: "w1",
      turn: 2,
    };
    const boxed: PlayedCard = {
      id: "b1",
      type: "tempura",
      as: { type: "tempura" },
      flipped: true,
      turn: 3,
    };
    const copied: PlayedCard = {
      id: "so1",
      type: "special-order",
      as: { type: "sashimi" },
      copying: "s1",
      flipped: false,
      turn: 4,
    };
    assert.equal(playedLabel(boxed), "Face-down box");
    assert.equal(playedLabel(copied), "Special Order: Sashimi");
    assert.equal(cardLabel(salmonOnWasabi), "Salmon Nigiri on wasabi");

    assert.equal(emptyWasabiExists(makePlayer({ played: [wasabiCard] })), true);
    assert.equal(emptyWasabiExists(makePlayer({ played: [wasabiCard, salmonOnWasabi] })), false);

    const menuCard: PlayedCard = { id: "m1", type: "menu", as: { type: "menu" }, flipped: false, turn: 1 };
    const targets = copyTargets(makePlayer({ played: [wasabiCard, menuCard, salmonOnWasabi] }));
    assert.deepEqual(targets.map((c) => c.id), ["w1", "n1"]);
  });

  it("promises kept/released/held seats accurately based on connection and game phase", () => {
    const draftRoom = makeRoom(makeGame({ phase: "draft" }));
    const finishedRoom = makeRoom(makeGame({ phase: "finished" }));
    const lobbyRoom = makeRoom(null);

    assert.equal(leavePromise(draftRoom, true), "kept");
    assert.equal(leavePromise(finishedRoom, true), "released");
    assert.equal(leavePromise(lobbyRoom, true), "released");
    assert.equal(leavePromise(draftRoom, false), "held");
    assert.equal(canEndGame(draftRoom, draftRoom.game!), true);
    assert.equal(canEndGame(finishedRoom, finishedRoom.game!), false);
    assert.equal(canEndGame(makeRoom(draftRoom.game, { hostId: "p2" }), draftRoom.game!), false);
  });

  it("identifies distinct choices even when two takeout calls offer the same cards", () => {
    const opt: PlayedCard = { id: "c1", type: "tempura", as: { type: "tempura" }, flipped: false, turn: 1 };
    const g1 = makeGame({
      choice: { kind: "takeout", options: [opt] },
      calls: [{ playerId: "p1", kind: "takeout", order: 1 }],
    });
    const g2 = makeGame({
      choice: { kind: "takeout", options: [opt] },
      calls: [{ playerId: "p1", kind: "takeout", order: 2 }],
    });
    assert.equal(choiceKeyOf(g1), choiceKeyOf(g2));
    assert.notEqual(choiceIdentity(g1), choiceIdentity(g2));
  });

  it("formats reveal events with player names", () => {
    const room = makeRoom(makeGame());
    assert.equal(eventText(room, { kind: "miso-discard", cardIds: ["c1", "c2"], playerIds: ["p1", "p2"] }), "Too much miso: all discarded");
    assert.equal(
      eventText(room, { kind: "uramaki", playerId: "p2", place: 1, points: 8 }),
      "Ken finished uramaki: place 1, +8",
    );
  });
});

describe("dialog priority and cues", () => {
  it("prioritizes an in-flight leave over end-game, end-game over pending choice, and choice over idle leave", () => {
    const game = makeGame({
      choice: { kind: "chopsticks", options: [{ id: "c1", type: "tempura" }] },
    });
    const room = makeRoom(game);
    const ui = createUiState();
    ui.leaveAsk = true;
    ui.endAsk = { code: "ABCDE", revision: 1 };
    ui.menuOpen = true;

    assert.equal(activeDialog(room, ui, true), "leave");
    assert.equal(activeDialog(room, ui, false), "end");

    ui.endAsk = null;
    assert.equal(activeDialog(room, ui, false), "choice");

    const quietRoom = makeRoom(makeGame());
    assert.equal(activeDialog(quietRoom, ui, false), "leave");
    ui.leaveAsk = false;
    assert.equal(activeDialog(quietRoom, ui, false), "menu");
  });

  it("selects distinct audio cues for dialog transitions", () => {
    assert.equal(dialogCue(null, "choice"), "prompt");
    assert.equal(dialogCue("choice", "end"), "open");
    assert.equal(dialogCue("end", "choice"), "close");
    assert.equal(dialogCue(null, "menu"), null);
    assert.equal(dialogCue("voice", null), null);
    assert.equal(dialogCue("plate", null), "close");
  });
});

describe("DomPatcher and FocusRestorer", () => {
  it("preserves unchanged region nodes, swaps only changed seats, and restores scroll offsets on reparsed panels", () => {
    withFakeDom(({ root }) => {
      const patcher = new DomPatcher(root);
      const seatOpen = '<nav class="seatbar" data-scroll-key="seats">';
      const s1 = '<div><button data-action="inspect-plate" data-key="p1">Mina 0</button></div>';
      const s2 = '<div><button data-action="inspect-plate" data-key="p2">Ken 0</button></div>';
      const s2Ready = '<div><button data-action="inspect-plate" data-key="p2">Ken 3</button></div>';
      const headerHtml = '<header><button data-action="toggle-music" aria-pressed="false">Off</button></header>';
      const dockHtml = '<div class="game-dock" data-scroll-key="dock"><button data-action="play">Play</button></div>';

      patcher.patch([
        region(headerHtml),
        { html: `${seatOpen}${s1}${s2}</nav>`, key: `${seatOpen}${s1}${s2}</nav>`, seats: { open: seatOpen, items: [s1, s2] } },
        region(dockHtml),
      ]);

      const headerBefore = root.children[0]!;
      const musicBtn = root.querySelector('[data-action="toggle-music"]') as HTMLElement;
      const railBefore = root.querySelector(".seatbar") as HTMLElement;
      const seat1Before = railBefore.children[0]!;
      const seat2Before = railBefore.children[1]!;
      const dockBefore = root.querySelector(".game-dock") as HTMLElement;
      railBefore.scrollLeft = 42;
      dockBefore.scrollTop = 18;
      musicBtn.focus();

      // Peer update changes seat 2 and dock, while header stays untouched.
      const scrolls = patcher.patch([
        region(headerHtml),
        { html: `${seatOpen}${s1}${s2Ready}</nav>`, key: `${seatOpen}${s1}${s2Ready}</nav>`, seats: { open: seatOpen, items: [s1, s2Ready] } },
        region('<div class="game-dock" data-scroll-key="dock"><button data-action="unpick">Change</button></div>'),
      ]);
      patcher.restoreScrolls(scrolls);

      assert.equal(root.children[0], headerBefore, "unchanged header node must be reused");
      assert.equal(root.querySelector(".seatbar"), railBefore, "seat rail must be reused");
      assert.equal(railBefore.children[0], seat1Before, "unchanged seat 1 must keep its DOM node");
      assert.notEqual(railBefore.children[1], seat2Before, "changed seat 2 must be swapped");
      assert.equal(railBefore.children[1]!.querySelector("button")?.textContent, "Ken 3", "swapped seat 2 must show updated score");
      assert.equal(railBefore.scrollLeft, 42, "seat rail scroll position must survive peer update");
      const dockAfter = root.querySelector(".game-dock") as HTMLElement;
      assert.notEqual(dockAfter, dockBefore, "changed dock must reparse");
      assert.equal(dockAfter.scrollTop, 18, "scroll offset must be restored onto reparsed scroll area");

      // Rekeying an in-place change (like cross-tab music sync) updates visible label + ARIA while keeping node & focus.
      const fromBtn = '<button data-action="toggle-music" aria-pressed="false">Off</button>';
      const toBtn = '<button data-action="toggle-music" aria-pressed="true">On</button>';
      const updatedHeader = `<header>${toBtn}</header>`;
      musicBtn.setAttribute("aria-pressed", "true");
      musicBtn.textContent = "On";
      assert.equal(patcher.rekey(musicBtn, fromBtn, toBtn), true);
      patcher.patch([
        region(updatedHeader),
        { html: `${seatOpen}${s1}${s2Ready}</nav>`, key: `${seatOpen}${s1}${s2Ready}</nav>`, seats: { open: seatOpen, items: [s1, s2Ready] } },
        region('<div class="game-dock" data-scroll-key="dock"><button data-action="unpick">Change</button></div>'),
      ]);
      assert.equal(root.children[0], headerBefore, "rekeyed header must keep its node");
      assert.equal(musicBtn.textContent, "On");
      assert.equal(musicBtn.getAttribute("aria-pressed"), "true");

      patcher.stale(headerBefore);
      patcher.patch([
        region(updatedHeader),
        { html: `${seatOpen}${s1}${s2Ready}</nav>`, key: `${seatOpen}${s1}${s2Ready}</nav>`, seats: { open: seatOpen, items: [s1, s2Ready] } },
        region('<div class="game-dock" data-scroll-key="dock"><button data-action="unpick">Change</button></div>'),
      ]);
      assert.notEqual(root.children[0], headerBefore, "stale region must reparse on next patch");
    });
  });

  it("moves focus into opened dialogs, returns focus to the opener on close, and preserves seat rail scroll", () => {
    withFakeDom(({ root, document }) => {
      const patcher = new DomPatcher(root);
      const restorer = new FocusRestorer(root);
      const openerHtml = '<header><button data-action="leave">Leave</button></header>';
      const dialogHtml =
        '<div class="modal-shade"><section role="dialog" data-dialog="leave"><h2 id="dlg-title" tabindex="-1">Leave?</h2><button data-action="cancel-leave" data-autofocus>Stay</button></section></div>';

      patcher.patch([region(openerHtml), region("")]);
      const leaveBtn = root.querySelector('[data-action="leave"]') as HTMLElement;
      leaveBtn.focus();

      // Open dialog: focus should jump to the autofocus button inside the dialog.
      const focusBeforeOpen = captureFocus(root);
      patcher.patch([region(openerHtml), region(dialogHtml)]);
      let openedSnapshot = 0;
      let returnedFid = "";
      restorer.restore({
        dialog: "leave",
        wasOpen: null,
        focus: focusBeforeOpen,
        choiceChanged: false,
        currentChoice: null,
        inLobby: false,
        moreOpen: false,
        focusAfterReveal: false,
        seatScroll: null,
        seatRail: null,
        morePanelBefore: null,
        choiceFocus: null,
        clearChoiceFocus: () => {},
        onDialogOpenedFromNone: () => {
          openedSnapshot += 1;
        },
        onDialogFocusReturned: (fid) => {
          returnedFid = fid;
        },
      });
      assert.equal(openedSnapshot, 1);
      assert.equal(document.activeElement, root.querySelector('[data-action="cancel-leave"]'));

      // Close dialog: focus must return to the Leave button that opened it.
      patcher.patch([region(openerHtml), region("")]);
      restorer.restore({
        dialog: null,
        wasOpen: "leave",
        focus: null,
        choiceChanged: false,
        currentChoice: null,
        inLobby: false,
        moreOpen: false,
        focusAfterReveal: false,
        seatScroll: null,
        seatRail: null,
        morePanelBefore: null,
        choiceFocus: null,
        clearChoiceFocus: () => {},
        onDialogOpenedFromNone: () => {},
        onDialogFocusReturned: (fid) => {
          returnedFid = fid;
        },
      });
      assert.equal(document.activeElement, root.querySelector('[data-action="leave"]'));
      assert.match(returnedFid, /data-action="leave"/);

      // Focus inside seat rail during a peer update must preserve the player's horizontal scroll.
      const seatHtml = '<nav class="seatbar"><div><button data-action="inspect-plate" data-key="p1">Mina</button></div></nav>';
      patcher.patch([region(seatHtml), region("")]);
      const rail = root.querySelector(".seatbar") as HTMLElement;
      const seatBtn = root.querySelector('[data-action="inspect-plate"]') as HTMLElement;
      seatBtn.focus();
      rail.scrollLeft = 0; // simulate focus-induced scroll reset
      restorer.restore({
        dialog: null,
        wasOpen: null,
        focus: captureFocus(root),
        choiceChanged: false,
        currentChoice: null,
        inLobby: false,
        moreOpen: false,
        focusAfterReveal: false,
        seatScroll: 85,
        seatRail: rail,
        morePanelBefore: null,
        choiceFocus: null,
        clearChoiceFocus: () => {},
        onDialogOpenedFromNone: () => {},
        onDialogFocusReturned: () => {},
      });
      assert.equal(rail.scrollLeft, 85);
    });
  });

  it("lands focus in the lobby when the focused in-game control disappears on game end, and restores choiceFocus when cancelling End game", () => {
    withFakeDom(({ root, document }) => {
      const patcher = new DomPatcher(root);
      const restorer = new FocusRestorer(root);

      // 1. Game-to-lobby transition: focused play button is removed when the host ends the game.
      const gameHtml = '<div class="game-dock"><button data-action="play">Play</button></div>';
      const lobbyHtml = '<section class="host-panel lobby"><button data-action="start">Start dinner</button></section>';
      patcher.patch([region(gameHtml), region("")]);
      const playBtn = root.querySelector('[data-action="play"]') as HTMLElement;
      playBtn.focus();
      const focusBeforeEnd = captureFocus(root);
      patcher.patch([region(lobbyHtml), region("")]);
      assert.equal(document.activeElement, document.body, "removing focused node resets activeElement to body");
      restorer.restore({
        dialog: null,
        wasOpen: null,
        focus: focusBeforeEnd,
        choiceChanged: false,
        currentChoice: null,
        inLobby: true,
        moreOpen: false,
        focusAfterReveal: false,
        seatScroll: null,
        seatRail: null,
        morePanelBefore: null,
        choiceFocus: null,
        clearChoiceFocus: () => {},
        onDialogOpenedFromNone: () => {},
        onDialogFocusReturned: () => {},
      });
      assert.equal(document.activeElement, root.querySelector('[data-action="start"]'));

      // 2. Cancelling End game over the same pending choice returns focus to End game and restores choice scroll.
      const choiceHtml =
        '<div class="modal-shade"><section role="dialog" data-dialog="choice"><h2 id="dlg-title" tabindex="-1" data-autofocus>Pick</h2><div class="scroll-content"><button data-action="choose" data-key="c1">Tempura</button></div><button data-action="end-game">End game</button></section></div>';
      patcher.patch([region(gameHtml), region(choiceHtml)]);
      let cleared = 0;
      restorer.restore({
        dialog: "choice",
        wasOpen: "end",
        focus: null,
        choiceChanged: false,
        currentChoice: "1:1:chopsticks:c1#1",
        inLobby: false,
        moreOpen: false,
        focusAfterReveal: false,
        seatScroll: null,
        seatRail: null,
        morePanelBefore: null,
        choiceFocus: { fid: '[data-action="end-game"]:not([data-key])', choice: "1:1:chopsticks:c1#1", scrolls: [24, 90] },
        clearChoiceFocus: () => {
          cleared += 1;
        },
        onDialogOpenedFromNone: () => {},
        onDialogFocusReturned: () => {},
      });
      assert.equal(cleared, 1);
      assert.equal(document.activeElement, root.querySelector('[data-action="end-game"]'));
      assert.equal((root.querySelector("[role=dialog]") as HTMLElement).scrollTop, 24);
      assert.equal((root.querySelector(".scroll-content") as HTMLElement).scrollTop, 90);
    });
  });
});

describe("Startup feedback", () => {
  it("waits for the table before timing a resume error and respects withdrawals", () => {
    const saved = globalThis.window;
    const timers: number[] = [];
    Object.assign(globalThis, { window: {
      clearTimeout() {},
      setTimeout(_fn: unknown, ms: number) { return timers.push(ms); },
    } });
    try {
      const toast = { className: "toast", textContent: "" } as HTMLElement;
      const feedback = new FeedbackController(toast, {} as HTMLElement, true);
      feedback.toast("Old game", "info", true);
      feedback.clearGameToast();
      feedback.toast("Dismissed");
      feedback.dropToast("Dismissed");
      feedback.finishLoading();
      assert.deepEqual(timers, []);

      const resumed = new FeedbackController(toast, {} as HTMLElement, true);
      resumed.toast("Seat lost", "error");
      resumed.clearGameToast();
      resumed.dropClickToLook();
      assert.deepEqual(timers, []);
      assert.equal(toast.textContent, "");
      resumed.finishLoading();
      assert.equal(toast.textContent, "Seat lost");
      assert.equal(toast.className, "toast show error");
      assert.deepEqual(timers, [5200]);

      resumed.beginLoading();
      resumed.toast("Game ended");
      assert.deepEqual(timers, [5200]);
      resumed.finishLoading();
      assert.equal(toast.textContent, "Game ended");
      assert.deepEqual(timers, [5200, 3200]);
    } finally {
      globalThis.window = saved;
    }
  });
});

describe("LookController Shift-to-look state machine", () => {
  it("releases pointer lock on Shift tap, relocks on next Shift tap, ignores Shift chords, and blocks relock under keyboard focus", () => {
    const saved = {
      document: globalThis.document,
      window: globalThis.window,
      Element: globalThis.Element,
      HTMLElement: globalThis.HTMLElement,
      Node: globalThis.Node,
      ResizeObserver: globalThis.ResizeObserver,
      CSS: globalThis.CSS,
    };
    const docListeners = new Map<string, Set<(e: unknown) => void>>();
    const winListeners = new Map<string, Set<(e: unknown) => void>>();
    const add = (map: Map<string, Set<(e: unknown) => void>>, type: string, fn: (e: unknown) => void, opts?: { signal?: AbortSignal }) => {
      if (!map.has(type)) map.set(type, new Set());
      map.get(type)!.add(fn);
      opts?.signal?.addEventListener("abort", () => map.get(type)?.delete(fn));
    };
    const emit = (map: Map<string, Set<(e: unknown) => void>>, type: string, ev: unknown) => {
      for (const fn of [...(map.get(type) ?? [])]) fn(ev);
    };

    class StubNode {}
    class StubElement extends StubNode {
      readonly attrs = new Map<string, string>();
      readonly classes = new Set<string>();
      readonly dataset: Record<string, string> = {};
      focusVisible = false;
      readonly classList = {
        toggle: (c: string, force?: boolean) => {
          const on = force === undefined ? !this.classes.has(c) : force;
          if (on) this.classes.add(c);
          else this.classes.delete(c);
        },
      };
      hasAttribute(n: string): boolean {
        return this.attrs.has(n);
      }
      toggleAttribute(n: string, force?: boolean): boolean {
        const on = force === undefined ? !this.attrs.has(n) : force;
        if (on) this.attrs.set(n, "");
        else this.attrs.delete(n);
        return on;
      }
      matches(sel: string): boolean {
        if (sel === ":focus-visible") return this.focusVisible;
        return false;
      }
      closest(): null {
        return null;
      }
      querySelector(): null {
        return null;
      }
      blur(): void {
        fakeDoc.activeElement = fakeDoc.body;
      }
    }

    const body = new StubElement();
    const appRoot = new StubElement();
    const uiEl = new StubElement();
    const buttonEl = new StubElement();
    buttonEl.dataset.action = "play";
    buttonEl.focusVisible = true;

    const fakeDoc = {
      body,
      activeElement: body as unknown,
      addEventListener: (t: string, fn: (e: unknown) => void, opts?: { signal?: AbortSignal }) => add(docListeners, t, fn, opts),
    };
    const fakeWin = {
      addEventListener: (t: string, fn: (e: unknown) => void, opts?: { signal?: AbortSignal }) => add(winListeners, t, fn, opts),
      clearTimeout: () => {},
      setTimeout: () => 0,
    };
    class StubResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }

    Object.assign(globalThis, {
      document: fakeDoc,
      window: fakeWin,
      Node: StubNode,
      Element: StubElement,
      HTMLElement: StubElement,
      ResizeObserver: StubResizeObserver,
      CSS: { escape: (s: string) => s },
    });

    try {
      const ui = createUiState();
      const game = makeGame();
      const room = makeRoom(game);
      let locked = false;
      let locks = 0;
      let releases = 0;
      const peerLooks: unknown[] = [];
      const fakeScene = {
        get pointerLocked() {
          return locked;
        },
        lockPointer() {
          locks += 1;
          locked = true;
        },
        releasePointer() {
          releases += 1;
          locked = false;
        },
        setSeatLook(id: string, value: unknown) { peerLooks.push([id, value]); },
      } as unknown as SushiScene;
      const fakeFeedback = {
        announce: () => () => {},
        toast: () => {},
        dropClickToLook: () => {},
        isToastShowing: () => false,
      } as unknown as FeedbackController;
      const fakeConn = { sendLook: () => {} } as unknown as RoomConnection;

      const controller = new LookController({
        appRoot: appRoot as unknown as HTMLElement,
        uiEl: uiEl as unknown as HTMLElement,
        ui,
        connection: fakeConn,
        feedback: fakeFeedback,
        currentGame: () => ({ room, game }),
        render: () => {},
      });
      // A snapshot can arrive while the startup watchdog has detached look input. Applying
      // it once keeps a stationary peer current without replaying it over newer live looks.
      room.players[1]!.look = { yaw: 0.25, pitch: 0 };
      controller.syncPeerLooks(room, fakeScene);
      assert.deepEqual(peerLooks, [["p2", { yaw: 0.25, pitch: 0 }]]);
      controller.setScene(fakeScene);
      controller.syncPeerLooks(room, fakeScene);
      assert.equal(peerLooks.length, 1);

      const keyEvent = (key: string, code: string, extra: Record<string, unknown> = {}) => ({
        key,
        code,
        repeat: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        target: body,
        getModifierState: () => false,
        ...extra,
      });

      // Enter pointer lock (player clicked table), then tap Shift -> releases pointer lock.
      locked = true;
      controller.onLookLock(true, false);
      emit(docListeners, "keydown", keyEvent("Shift", "ShiftLeft", { shiftKey: true }));
      emit(docListeners, "keyup", keyEvent("Shift", "ShiftLeft", { shiftKey: false }));
      assert.equal(releases, 1, "Shift tap while locked must release pointer lock");
      assert.equal(locked, false);

      // Shift+Tab chord must NOT relock.
      emit(docListeners, "keydown", keyEvent("Shift", "ShiftLeft", { shiftKey: true }));
      emit(docListeners, "keydown", keyEvent("Tab", "Tab", { shiftKey: true }));
      emit(docListeners, "keyup", keyEvent("Shift", "ShiftLeft", { shiftKey: false }));
      assert.equal(locks, 0, "Shift+Tab chord must not relock pointer");

      // Plain Shift tap when unblocked relocks pointer.
      emit(docListeners, "keydown", keyEvent("Shift", "ShiftLeft", { shiftKey: true }));
      emit(docListeners, "keyup", keyEvent("Shift", "ShiftLeft", { shiftKey: false }));
      assert.equal(locks, 1, "plain Shift tap after Shift release must relock pointer");

      // Release via Shift again, then focus a button with keyboard (:focus-visible) -> blocks Shift relock & keeps focus.
      emit(docListeners, "keydown", keyEvent("Shift", "ShiftLeft", { shiftKey: true }));
      emit(docListeners, "keyup", keyEvent("Shift", "ShiftLeft", { shiftKey: false }));
      assert.equal(releases, 2);

      fakeDoc.activeElement = buttonEl;
      emit(docListeners, "focusin", { target: buttonEl });
      assert.equal(uiEl.hasAttribute("data-shift-blocked"), true, "keyboard focus must set data-shift-blocked");

      emit(docListeners, "keydown", keyEvent("Shift", "ShiftLeft", { shiftKey: true }));
      emit(docListeners, "keyup", keyEvent("Shift", "ShiftLeft", { shiftKey: false }));
      assert.equal(locks, 1, "Shift tap must not relock while keyboard focus is active");
      assert.equal(fakeDoc.activeElement, buttonEl, "Shift tap must preserve keyboard focus");

      controller.dispose();
    } finally {
      Object.assign(globalThis, saved);
    }
  });
});
