import {
  DISHES,
  DISH_KEYS,
  FRUIT_CARD_ICONS,
  FRUIT_TYPES,
  menuDishKeys,
} from "../../game/catalog";
import type { GameView, ScoreItem } from "../../game/types";
import type { Avatar } from "../../shared/avatars";
import { avatar, dishImage, escape, icon, seatColors } from "./primitives";
import { sfx } from "../audio/sfx";

/*
 * Score presentation. Everything shown here is derived from the authoritative GameView: the tally
 * only replays the points in `roundScores` / `dessertScores` and always lands on `player.score`.
 * Nothing here delays or gates a game action.
 *
 * The tally lives inside the score dialog, which main.ts re-renders as a whole. To survive those
 * re-renders, its markup is anchored to the show's start time: CSS animations get negative delays
 * (`--t0`), and running totals are painted from the same clock. Ambient effects (round banner,
 * seat badges, confetti) live in a persistent layer that main.ts never re-renders.
 */

type ScoreDish = ScoreItem["dish"];

/** A dish as drawn in effects; "flipped" is a face-down takeout card. */
interface DishFace {
  readonly type: ScoreDish;
  readonly variant?: number;
}

interface TallyToken {
  readonly dish: ScoreDish;
  readonly variant: number | undefined;
  readonly points: number;
  readonly label: string;
  readonly dessert: boolean;
  /** Index into `TallyPlan.steps`. */
  readonly step: number;
}

interface TallyRow {
  readonly id: string;
  readonly name: string;
  /** Seat index in `GameView.players` (avatar color). */
  readonly seat: number;
  readonly tokens: readonly TallyToken[];
  /** Score before this tally (authoritative score minus the tallied points). */
  readonly base: number;
  /** Authoritative `PublicPlayer.score`. */
  readonly final: number;
  readonly gain: number;
  /** Standing before the tally; rows are listed in final standing order. */
  readonly from: number;
  readonly winner: boolean;
}

interface TallyStep {
  readonly dish: ScoreDish;
  readonly variant: number | undefined;
  readonly dessert: boolean;
  /** Milliseconds after the show starts. */
  readonly at: number;
}

interface TallyPlan {
  readonly final: boolean;
  readonly round: number;
  readonly totalRounds: number;
  readonly rows: readonly TallyRow[];
  readonly steps: readonly TallyStep[];
  readonly stepMs: number;
  /** Largest running total, for the progress washes. */
  readonly scale: number;
  readonly reorderAt: number;
  readonly celebrateAt: number;
  readonly end: number;
  readonly menu: readonly DishFace[];
}

const INTRO = 560;
const POP_TO_LAND = 260;
const ROLL = 340;
const REORDER = 720;
const CROWN = 950;
const STEP_BUDGET = 5200;
/** Reduced motion skips the tally show; a watched final still gets its fanfare after this pause. */
const CALM_CELEBRATE = 500;
const STALE_CUE_MS = 400;
const STEP_MIN = 430;
const STEP_MAX = 720;
/** Token counts above which a row tightens its gaps (tokens also shrink to fit). */
const DENSE_TOKENS = 7;
const DENSER_TOKENS = 9;
/** Tables larger than this use shorter rows so eight seats fit the dialog. */
const CROWDED_ROWS = 5;
const FALLBACK_ROUNDS = 3;

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));
const easeOut = (t: number) => 1 - (1 - t) ** 3;

export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Signed points for chips: +3, −3, 0. */
function signed(points: number): string {
  return points > 0 ? `+${points}` : points < 0 ? `−${-points}` : "0";
}

function total(points: number): string {
  return points < 0 ? `−${-points}` : String(points);
}

function dishColor(dish: ScoreDish): string {
  return dish === "flipped" ? "#d9b48a" : DISHES[dish].color;
}

/** Fruit items are scored per fruit (label starts with it); show that fruit's double-icon card. */
function itemVariant(item: ScoreItem): number | undefined {
  if (item.dish !== "fruit") return undefined;
  const fruit = FRUIT_TYPES.find((type) => item.label.startsWith(type));
  if (fruit === undefined) return undefined;
  const variant = FRUIT_CARD_ICONS.findIndex(
    ([a, b]) => a === fruit && b === fruit,
  );
  return variant === -1 ? undefined : variant;
}

const DISH_ORDER = new Map<ScoreDish, number>([
  ...DISH_KEYS.map((key, index): [ScoreDish, number] => [key, index]),
  ["flipped", DISH_KEYS.length],
]);

/** Menu order, flipped boxes after the round's dishes, desserts last. */
function stepRank(dish: ScoreDish, dessert: boolean): number {
  return (dessert ? 100 : 0) + (DISH_ORDER.get(dish) ?? 0);
}

interface RawToken {
  readonly item: ScoreItem;
  readonly dessert: boolean;
  readonly variant: number | undefined;
  readonly key: string;
}

/** The round (or final) tally for a scored view; null while a round is being played. */
export function planTally(game: GameView): TallyPlan | null {
  const final = game.phase === "finished";
  if (!final && game.phase !== "round-end") return null;
  const round = game.roundScores.find((r) => r.round === game.round);
  const raw = game.players.map((player) => {
    const roundItems =
      round?.players.find((s) => s.playerId === player.id)?.items ?? [];
    const dessertItems = final
      ? (game.dessertScores?.find((s) => s.playerId === player.id)?.items ??
        [])
      : [];
    return [
      ...roundItems.map((item) => ({ item, dessert: false })),
      ...dessertItems.map((item) => ({ item, dessert: true })),
    ].map(({ item, dessert }): RawToken => {
      const variant = itemVariant(item);
      return {
        item,
        dessert,
        variant,
        key: `${dessert ? "d" : "r"}:${item.dish}:${variant ?? ""}`,
      };
    });
  });

  const stepKeys = new Map<string, RawToken>();
  for (const token of raw.flat())
    if (!stepKeys.has(token.key)) stepKeys.set(token.key, token);
  const ordered = [...stepKeys.values()].sort(
    (a, b) =>
      stepRank(a.item.dish, a.dessert) - stepRank(b.item.dish, b.dessert) ||
      (a.variant ?? -1) - (b.variant ?? -1),
  );
  const stepMs =
    ordered.length === 0
      ? 0
      : Math.round(clamp(STEP_BUDGET / ordered.length, STEP_MIN, STEP_MAX));
  const steps = ordered.map(
    (token, index): TallyStep => ({
      dish: token.item.dish,
      variant: token.variant,
      dessert: token.dessert,
      at: INTRO + index * stepMs,
    }),
  );
  const stepOf = new Map(ordered.map((token, index) => [token.key, index]));

  const drafts = game.players.map((player, seat) => {
    const tokens = (raw[seat] ?? [])
      .map(
        (token): TallyToken => ({
          dish: token.item.dish,
          variant: token.variant,
          points: token.item.points,
          label: token.item.label,
          dessert: token.dessert,
          step: stepOf.get(token.key) ?? 0,
        }),
      )
      .sort((a, b) => a.step - b.step);
    const gain = tokens.reduce((sum, token) => sum + token.points, 0);
    let running = player.score - gain;
    let peak = Math.max(running, player.score);
    for (const token of tokens) {
      running += token.points;
      peak = Math.max(peak, running);
    }
    return {
      id: player.id,
      name: player.name,
      seat,
      tokens,
      base: player.score - gain,
      final: player.score,
      gain,
      peak,
    };
  });

  const winners = new Set(final ? game.winners : []);
  const from = new Map(
    [...drafts]
      .sort((a, b) => b.base - a.base || a.seat - b.seat)
      .map((draft, index) => [draft.id, index]),
  );
  const rows = [...drafts]
    .sort(
      (a, b) =>
        b.final - a.final ||
        Number(winners.has(b.id)) - Number(winners.has(a.id)) ||
        a.seat - b.seat,
    )
    .map(
      ({ peak: _peak, ...draft }): TallyRow => ({
        ...draft,
        from: from.get(draft.id) ?? 0,
        winner: winners.has(draft.id),
      }),
    );

  const last = steps[steps.length - 1];
  const landed = last ? last.at + POP_TO_LAND + ROLL : INTRO;
  const reorderAt = landed + 220;
  const celebrateAt = reorderAt + REORDER + 120;
  return {
    final,
    round: game.round,
    totalRounds: game.totalRounds || FALLBACK_ROUNDS,
    rows,
    steps,
    stepMs,
    scale: Math.max(1, ...drafts.map((d) => d.peak)),
    reorderAt,
    celebrateAt,
    end: final ? celebrateAt + CROWN : reorderAt + REORDER,
    menu: menuDishKeys(game.menu).map((type) => ({ type })),
  };
}

/** Running total shown at `elapsed` ms; exactly `row.final` once the show is over. */
function tallyValue(
  plan: TallyPlan,
  row: TallyRow,
  elapsed: number,
): number {
  if (elapsed >= plan.end) return row.final;
  let value = row.base;
  for (const token of row.tokens) {
    const land = (plan.steps[token.step]?.at ?? 0) + POP_TO_LAND;
    value += token.points * easeOut(clamp((elapsed - land) / ROLL, 0, 1));
  }
  return Math.round(value);
}

function fill(plan: TallyPlan, value: number): string {
  return clamp(value / plan.scale, 0, 1).toFixed(3);
}

function roundDots(round: number, totalRounds: number, finished: boolean): string {
  return Array.from(
    { length: totalRounds },
    (_, i) =>
      `<b class="${i + 1 < round || finished ? "done" : i + 1 === round ? "current" : ""}"></b>`,
  ).join("");
}

function winnerTitle(plan: TallyPlan, selfId: string): string {
  const winners = plan.rows.filter((row) => row.winner);
  const selfWon = winners.some((row) => row.id === selfId);
  const names = [
    ...(selfWon ? ["You"] : []),
    ...winners.filter((row) => row.id !== selfId).map((row) => row.name),
  ];
  if (names.length === 0) return "Final scores";
  const joined =
    names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
  return `${joined} ${names.length === 1 && !selfWon ? "wins" : "win"}!`;
}

function tokenHtml(token: TallyToken, at: number, first: boolean): string {
  const tone =
    token.points < 0 ? " neg" : token.points === 0 ? " zero" : "";
  const sep =
    token.dessert && first
      ? `<i class="tally-sep" style="--at:${at}ms"></i>`
      : "";
  return `${sep}<span class="tally-token${tone}${token.dessert ? " dessert" : ""}" data-points="${token.points}" title="${escape(`${token.label}: ${signed(token.points)}`)}" style="--at:${at}ms;--dish-color:${escape(dishColor(token.dish))}"><span class="tally-plate">${dishImage(token.dish, token.variant)}</span><b>${signed(token.points)}</b></span>`;
}

export interface TallyMarkup {
  /** Inline custom properties for the dialog element (animation clock). */
  readonly style: string;
  readonly settled: boolean;
  readonly head: string;
  readonly board: string;
}

/**
 * Markup for the tally at `elapsed` ms into its show (Infinity: settled, no animation).
 * Rows are in final standing order; before the reorder beat they are shifted to their old standing.
 */
export function tallyMarkup(
  plan: TallyPlan,
  { elapsed, selfId, avatars }: { elapsed: number; selfId: string; avatars?: ReadonlyMap<string, Avatar> },
): TallyMarkup {
  const settled = elapsed >= plan.end;
  const style = settled
    ? ""
    : `--t0:${-Math.round(elapsed)}ms;--step:${plan.stepMs}ms;--reorder-at:${plan.reorderAt}ms;--celebrate-at:${plan.celebrateAt}ms`;
  const title = plan.final
    ? winnerTitle(plan, selfId)
    : `Round ${plan.round}`;
  const titleHtml =
    plan.final && !settled
      ? `<span class="title-wait" aria-hidden="true">Final tally</span><span class="title-won">${escape(title)}</span>`
      : `<span>${escape(title)}</span>`;
  const spot = `<div class="tally-spot" aria-hidden="true">${
    settled
      ? ""
      : plan.steps
          .map(
            (step) =>
              `<span class="spot-dish${step.dessert ? " dessert" : ""}" style="--at:${step.at}ms;--dish-color:${escape(dishColor(step.dish))}">${dishImage(step.dish, step.variant)}</span>`,
          )
          .join("")
  }<span class="spot-end">${icon(plan.final ? "crown" : "star")}</span></div>`;
  const head = `<header class="tally-head"><div><span class="round-dots tally-dots" aria-hidden="true">${roundDots(plan.round, plan.totalRounds, plan.final)}</span><h2 id="dlg-title" class="tally-title" tabindex="-1">${titleHtml}</h2></div>${spot}</header>`;

  const rows = plan.rows
    .map((row, index) => {
      const me = row.id === selfId;
      const value = tallyValue(plan, row, elapsed);
      let firstDessert = true;
      const tokens = row.tokens.length
        ? row.tokens
            .map((token) => {
              const html = tokenHtml(
                token,
                plan.steps[token.step]?.at ?? INTRO,
                token.dessert && firstDessert,
              );
              if (token.dessert) firstDessert = false;
              return html;
            })
            .join("")
        : `<span class="tally-empty">${icon("plate")}</span>`;
      const shift = row.from - index;
      const gainTone =
        row.gain < 0 ? " neg" : row.gain === 0 ? " zero" : "";
      const spoken = row.tokens
        .map((token) => `${token.label} ${signed(token.points)}`)
        .join(", ");
      return `<li class="tally-row${me ? " me" : ""}${row.winner ? " winner" : ""}${shift > 0 ? " rise" : ""}" data-tally-row data-player="${escape(row.id)}" data-name="${escape(row.name)}" data-gain="${row.gain}" style="--from:${row.from};--shift:${shift};--z:${shift > 0 ? 3 : shift < 0 ? 1 : 2};--fill:${fill(plan, value)};--seat-color:${seatColors[row.seat % seatColors.length] ?? "#d9a36f"}"><span class="tally-fill" aria-hidden="true"></span><span class="tally-who" aria-hidden="true">${avatar(row.name, row.seat, "", avatars?.get(row.id))}${row.winner ? `<span class="tally-crown">${icon("crown")}</span>` : ""}</span><span class="tally-name" aria-hidden="true">${escape(row.name)}${me ? "<small>you</small>" : ""}</span><span class="tally-tokens${row.tokens.length > DENSER_TOKENS ? " denser" : row.tokens.length > DENSE_TOKENS ? " dense" : ""}" aria-hidden="true">${tokens}</span><span class="tally-score" aria-hidden="true"><strong class="tally-total" data-score="${row.final}">${total(value)}</strong><small class="tally-gain${gainTone}">${signed(row.gain)}</small></span><span class="sr-only">${escape(row.name)}${me ? " (you)" : ""}${row.winner ? ", winner" : ""}: ${row.final} points, ${signed(row.gain)} ${plan.final ? "from round and dessert" : "this round"}${spoken ? `. ${escape(spoken)}` : ""}</span></li>`;
    })
    .join("");
  const board = `<ol class="tally-rows${plan.rows.length > CROWDED_ROWS ? " crowded" : ""}" data-tally aria-label="Standings">${rows}</ol>`;
  return { style, settled, head, board };
}

interface BoundRow {
  readonly row: TallyRow;
  readonly scoreEl: HTMLElement;
  readonly fillEl: HTMLElement | null;
  lastScoreText: string;
  lastFill: string;
}

/** Paints running totals and progress washes into cached row elements. */
function paintTally(rows: readonly BoundRow[], plan: TallyPlan, elapsed: number): void {
  for (let i = 0; i < rows.length; i += 1) {
    const bound = rows[i]!;
    const value = tallyValue(plan, bound.row, elapsed);
    const text = total(value);
    if (bound.lastScoreText !== text) {
      bound.lastScoreText = text;
      bound.scoreEl.textContent = text;
      if (bound.scoreEl.getAnimations().length === 0)
        bound.scoreEl.animate(
          [{ transform: "scale(1.16)" }, { transform: "scale(1)" }],
          { duration: 260, easing: "cubic-bezier(.2,.8,.3,1)" },
        );
    }
    if (bound.fillEl) {
      const nextFill = fill(plan, value);
      if (bound.lastFill !== nextFill) {
        bound.lastFill = nextFill;
        // On the wash itself, its only reader: set on the row it would restyle the row's animated tokens too.
        bound.fillEl.style.setProperty("--fill", nextFill);
      }
    }
  }
}

interface ScoreShowHooks {
  /** The show finished (or was skipped): re-render the settled tally. */
  readonly settle: () => void;
  /** A watched final tally reached its winner beat. */
  readonly celebrate: (plan: TallyPlan) => void;
}

/**
 * Clock for the score tally. `track` follows the authoritative phase key every render; a new key
 * starts a show. Shows that were not watched live (first view after load or reconnect, reduced
 * motion) start settled, so nothing historical replays.
 */
export class ScoreShow {
  private key = "";
  private startedAt: number | null = null;
  private current: TallyPlan | null = null;
  private root: ParentNode | null = null;
  private boundBoard: Element | null = null;
  private boundPlan: TallyPlan | null = null;
  private boundRows: BoundRow[] = [];
  private frame = 0;
  private timer: number | undefined;
  private celebrated = false;
  private beats: number[] = [];
  private silent = false;

  constructor(private readonly hooks: ScoreShowHooks) {}

  /** `live`: the phase change was witnessed. `animate`: also play the tally motion (false under reduced motion). */
  track(key: string, plan: TallyPlan | null, animate: boolean, live = animate): void {
    if (key !== this.key) {
      this.stop();
      this.key = key;
      this.silent = false;
      this.celebrated = false;
      this.startedAt = animate && plan ? performance.now() : null;
      if (this.startedAt !== null && plan) {
        this.scheduleSounds(plan);
        if (plan.final)
          this.timer = window.setTimeout(
            () => this.celebrate(),
            plan.celebrateAt,
          );
      } else if (live && plan?.final) {
        this.timer = window.setTimeout(() => this.celebrate(), CALM_CELEBRATE);
      }
    }
    this.current = plan;
  }

  /** Plan of the tracked phase, from the latest `track` call. */
  get plan(): TallyPlan | null {
    return this.current;
  }

  /** Milliseconds into the current show; Infinity when settled. */
  elapsed(): number {
    return this.startedAt === null
      ? Infinity
      : performance.now() - this.startedAt;
  }

  /** The page lost track of the table (reconnect): the pending tally still plays out, but without its cues. */
  silence(): void {
    this.silent = true;
    this.clearSounds();
  }

  skip(): void {
    if (this.startedAt === null) return;
    this.startedAt = null;
    this.clearSounds();
    this.stopFrames();
    this.celebrate();
  }

  /** Call after each render: keeps the paint loop running only while a live tally is on screen. */
  attach(root: ParentNode): void {
    this.root = root;
    const board = root.querySelector("[data-tally]");
    if (board === null) {
      this.clearSounds();
      this.clearBound();
      this.stopFrames();
      return;
    }
    const plan = this.current;
    const live = plan !== null && this.elapsed() < plan.end;
    if (live) {
      if (board !== this.boundBoard || plan !== this.boundPlan) {
        this.bindRows(board, plan);
      }
      if (this.frame === 0) this.frame = requestAnimationFrame(this.tick);
    } else {
      this.clearBound();
      this.stopFrames();
    }
  }

  dispose(): void {
    this.stop();
    this.clearBound();
    this.root = null;
    this.current = null;
  }

  private bindRows(board: Element, plan: TallyPlan): void {
    const byId = new Map<string, TallyRow>();
    for (let i = 0; i < plan.rows.length; i += 1) {
      const r = plan.rows[i]!;
      byId.set(r.id, r);
    }
    const bound: BoundRow[] = [];
    for (const el of board.querySelectorAll<HTMLElement>("[data-tally-row]")) {
      const id = el.dataset.player;
      const row = id !== undefined ? byId.get(id) : undefined;
      const scoreEl = el.querySelector<HTMLElement>(".tally-total");
      if (!row || !scoreEl) continue;
      const fillEl = el.querySelector<HTMLElement>(".tally-fill");
      bound.push({
        row,
        scoreEl,
        fillEl,
        lastScoreText: scoreEl.textContent ?? "",
        lastFill: fillEl?.style.getPropertyValue("--fill") || el.style.getPropertyValue("--fill") || "",
      });
    }
    this.boundBoard = board;
    this.boundPlan = plan;
    this.boundRows = bound;
  }

  private clearBound(): void {
    this.boundBoard = null;
    this.boundPlan = null;
    this.boundRows = [];
  }

  private readonly tick = (): void => {
    this.frame = 0;
    const { current: plan, root } = this;
    if (!plan || !root) return;
    const elapsed = this.elapsed();
    if (elapsed >= plan.end) {
      this.startedAt = null;
      this.hooks.settle();
      return;
    }
    if (this.boundBoard && this.boundPlan === plan) {
      paintTally(this.boundRows, plan, elapsed);
    }
    this.frame = requestAnimationFrame(this.tick);
  };

  private celebrate(): void {
    window.clearTimeout(this.timer);
    this.timer = undefined;
    if (this.celebrated || !this.current?.final) return;
    this.celebrated = true;
    if (!this.silent) sfx.play("fanfare");
    this.hooks.celebrate(this.current);
  }

  private stopFrames(): void {
    if (this.frame !== 0) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  /** One bell per tallied dish, climbing a scale so a long tally reads as a tune, then a swoosh for the reorder. */
  private scheduleSounds(plan: TallyPlan): void {
    this.clearSounds();
    const later = (at: number, play: () => void): void => {
      this.beats.push(
        window.setTimeout(() => {
          // A frozen tab delivers timers late: a cue that missed its beat is dropped, not stacked on the rest.
          if (this.elapsed() <= at + STALE_CUE_MS) play();
        }, at),
      );
    };
    plan.steps.forEach((step, index) => {
      const loss = plan.rows.some((row) =>
        row.tokens.some((token) => token.step === index && token.points < 0),
      );
      later(step.at + POP_TO_LAND, () =>
        sfx.play(loss ? "penalty" : step.dessert ? "dessertTally" : "tally", {
          pitch: Math.min(index, 14),
        }),
      );
    });
    later(plan.reorderAt, () => sfx.play("swoosh"));
  }

  private clearSounds(): void {
    for (const beat of this.beats) window.clearTimeout(beat);
    this.beats = [];
  }

  private stop(): void {
    this.clearSounds();
    this.stopFrames();
    window.clearTimeout(this.timer);
    this.timer = undefined;
  }
}

/* ------------------------------------------------------------------------------------------------
 * Ambient effects layer
 * ---------------------------------------------------------------------------------------------- */

type FxGroup = "banner" | "seat" | "party";

export interface SeatBadge {
  /** Avatar element in the seat bar. */
  readonly anchor: Element;
  /** Score element in the seat bar, for mid-round points. */
  readonly score: Element | null;
  readonly dishes: readonly DishFace[];
  /** Mid-round points from the reveal (uramaki), 0 for none. */
  readonly points: number;
}

/* Effect timelines run linearly; each keyframe eases into the next, so holds keep their length. */
const POP = "cubic-bezier(.2,.9,.3,1.25)";
const SETTLE = "cubic-bezier(.3,.7,.3,1)";
const LEAVE = "cubic-bezier(.5,0,.75,.4)";

const CONFETTI_PIECES = 42;
const PETAL_COLORS = ["#d65e42", "#173d35", "#d0a445", "#839966", "#f2b49b"];

/**
 * Non-interactive effects above the UI. Every element is removed when its animation ends, and
 * `clear` cancels a group immediately (phase changes, leaving the table, page hide).
 */
export class TableFx {
  private readonly layer: HTMLElement;
  private readonly live = new Map<HTMLElement, { group: FxGroup; animations: Animation[] }>();

  constructor(host: HTMLElement) {
    this.layer = document.createElement("div");
    this.layer.className = "fx-layer";
    this.layer.setAttribute("aria-hidden", "true");
    host.append(this.layer);
  }

  roundBanner(round: number, totalRounds: number): void {
    this.clear("banner");
    const el = document.createElement("div");
    el.className = "fx-banner";
    el.innerHTML = `<span>${round === totalRounds ? "Final round" : "Round"}</span><strong>${round}</strong><span class="round-dots">${roundDots(round, totalRounds, false)}</span>`;
    const calm = prefersReducedMotion();
    this.spawn(el, "banner", () => [
      el.animate(
        calm
          ? [{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }]
          : [
              { opacity: 0, transform: "translate(-50%, -40px) scale(.8) rotate(-6deg)", easing: POP },
              { opacity: 1, transform: "translate(-50%, 4px) scale(1.04) rotate(1.5deg)", offset: 0.16, easing: SETTLE },
              { opacity: 1, transform: "translate(-50%, 0) scale(1) rotate(0)", offset: 0.26 },
              { opacity: 1, transform: "translate(-50%, 0) scale(1) rotate(0)", offset: 0.8, easing: LEAVE },
              { opacity: 0, transform: "translate(-50%, -26px) scale(.94) rotate(0)" },
            ],
        { duration: calm ? 1600 : 2200, fill: "both" },
      ),
    ]);
  }

  /** Pops each player's just-revealed dishes onto their avatar in the seat bar. */
  seatBadges(badges: readonly SeatBadge[]): void {
    const calm = prefersReducedMotion();
    // Every seat is measured before the first badge goes in: a measure after one would lay the page out again.
    const at = badges.map((badge) => {
      const rect = badge.anchor.getBoundingClientRect();
      const score =
        rect.width !== 0 && badge.points !== 0
          ? badge.score && badge.score !== badge.anchor
            ? badge.score.getBoundingClientRect()
            : rect
          : null;
      return { rect, score };
    });
    badges.forEach((badge, index) => {
      const delay = index * 70;
      const { rect, score } = at[index]!;
      if (rect.width === 0) return;
      badge.dishes.slice(0, 3).forEach((dish, stack) => {
        const el = document.createElement("div");
        el.className = "fx-badge";
        el.style.left = `${rect.right - 14 + stack * 13}px`;
        el.style.top = `${rect.top - 22 - stack * 3}px`;
        el.style.setProperty("--dish-color", dishColor(dish.type));
        el.innerHTML = dishImage(dish.type, dish.variant);
        const start = delay + stack * 90;
        this.spawn(el, "seat", () => [
          el.animate(
            calm
              ? [{ opacity: 0 }, { opacity: 1, offset: 0.1 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }]
              : [
                  { opacity: 0, transform: "translateY(10px) scale(.2)", easing: POP },
                  { opacity: 1, transform: "translateY(-3px) scale(1.15)", offset: 0.1, easing: SETTLE },
                  { opacity: 1, transform: "translateY(0) scale(1)", offset: 0.16 },
                  { opacity: 1, transform: "translateY(0) scale(1)", offset: 0.84, easing: LEAVE },
                  { opacity: 0, transform: "translateY(-8px) scale(.7)" },
                ],
            { duration: 2300, delay: start, fill: "both" },
          ),
        ]);
      });
      if (score) {
        const el = document.createElement("div");
        el.className = `fx-points${badge.points < 0 ? " neg" : ""}`;
        el.textContent = signed(badge.points);
        el.style.left = `${score.left + score.width / 2}px`;
        el.style.top = `${score.top - 6}px`;
        this.spawn(el, "seat", () => [
          el.animate(
            calm
              ? [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }]
              : [
                  { opacity: 0, transform: "translate(-50%, 6px) scale(.6)", easing: POP },
                  { opacity: 1, transform: "translate(-50%, -14px) scale(1.1)", offset: 0.18, easing: SETTLE },
                  { opacity: 1, transform: "translate(-50%, -22px) scale(1)", offset: 0.75, easing: LEAVE },
                  { opacity: 0, transform: "translate(-50%, -40px) scale(.9)" },
                ],
            { duration: 2000, delay: delay + 350, fill: "both" },
          ),
        ]);
      }
    });
  }

  /** Menu dishes and paper petals rain over the table for the winner beat. Skipped for reduced motion. */
  celebrate(menu: readonly DishFace[]): void {
    if (prefersReducedMotion()) return;
    this.clear("party");
    const width = window.innerWidth;
    const height = window.innerHeight;
    for (let i = 0; i < CONFETTI_PIECES; i += 1) {
      const dish = i % 3 === 0 ? menu[(i / 3) % menu.length] : undefined;
      const el = document.createElement("div");
      if (dish) {
        el.className = "fx-confetti dish";
        el.innerHTML = dishImage(dish.type, dish.variant);
      } else {
        el.className = "fx-confetti petal";
        el.style.setProperty("--petal", PETAL_COLORS[i % PETAL_COLORS.length] ?? "#d65e42");
      }
      const x = (0.04 + 0.92 * ((i * 0.618034) % 1)) * width;
      const sway = (Math.random() - 0.5) * 160;
      const spin = (Math.random() - 0.5) * (dish ? 220 : 900);
      el.style.left = `${x}px`;
      this.spawn(el, "party", () => [
        el.animate(
          [
            { transform: "translate3d(0, -12vh, 0) rotate(0deg)", opacity: 0 },
            { opacity: 1, offset: 0.08 },
            { transform: `translate3d(${sway}px, ${height * 0.55}px, 0) rotate(${spin / 2}deg)`, offset: 0.55 },
            { transform: `translate3d(${-sway / 2}px, ${height + 80}px, 0) rotate(${spin}deg)`, opacity: 1 },
          ],
          {
            duration: 2600 + Math.random() * 1600,
            delay: Math.random() * 900,
            easing: "cubic-bezier(.3,.1,.6,1)",
            fill: "both",
          },
        ),
      ]);
    }
  }

  clear(group?: FxGroup): void {
    for (const [el, entry] of this.live) {
      if (group !== undefined && entry.group !== group) continue;
      for (const animation of entry.animations) animation.cancel();
      this.drop(el);
    }
  }

  dispose(): void {
    this.clear();
    this.layer.remove();
  }

  private spawn(el: HTMLElement, group: FxGroup, animate: () => Animation[]): void {
    this.layer.append(el);
    const animations = animate();
    this.live.set(el, { group, animations });
    Promise.all(animations.map((animation) => animation.finished)).then(
      () => this.drop(el),
      () => this.drop(el),
    );
  }

  private drop(el: HTMLElement): void {
    if (!this.live.delete(el)) return;
    el.remove();
  }
}
