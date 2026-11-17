import type { DishKey, Menu } from './catalog';

export type Phase = 'draft' | 'actions' | 'round-end' | 'finished';

/** One physical card. `variant` meaning is per dish (see catalog), `order` is the printed action priority. */
export interface Card {
  id: string;
  type: DishKey;
  variant?: number;
  order?: number;
}

/** What a played card counts as. Equals the card itself unless it is a Special Order copy. */
export interface Face {
  type: DishKey;
  variant?: number;
  order?: number;
}

/** A card in a player's play area. All fields are public information. */
export interface PlayedCard extends Card {
  /** The card this one counts as (differs from type/variant only for special-order). */
  as: Face;
  /** Face-down via Takeout Box (or copied from such a card): worth 2, no longer its dish. */
  flipped: boolean;
  /** Wasabi (id) this nigiri sits on. */
  onWasabi?: string;
  /** Card id a special-order copied. */
  copying?: string;
  /** Turn number (within the round) when this card was played. */
  turn: number;
}

export interface CardAsk {
  type: DishKey;
  /** Omit to ask for the card type in general. */
  variant?: number;
}

export interface ScoreItem {
  dish: DishKey | 'flipped';
  label: string;
  points: number;
}

export interface PlayerScore {
  playerId: string;
  total: number;
  items: ScoreItem[];
}

export interface RoundScore {
  round: number;
  players: PlayerScore[];
}

export type PlayVia = 'pick' | 'chopsticks' | 'spoon' | 'menu';

export interface RevealPlay {
  playerId: string;
  via: PlayVia;
  card: PlayedCard;
}

export type RevealEvent =
  | { kind: 'chopsticks'; playerId: string }
  | { kind: 'spoon'; playerId: string; ask: CardAsk; from: string | null }
  | { kind: 'menu'; playerId: string; cardId: string | null }
  | { kind: 'takeout'; playerId: string; flipped: string[] }
  | { kind: 'special-order'; playerId: string; copied: string | null }
  | { kind: 'miso-discard'; cardIds: string[]; playerIds: string[] }
  | { kind: 'uramaki'; playerId: string; place: number; points: number };

/** Public record of one turn: what was revealed, in order, and which bonus actions fired. */
export interface Reveal {
  round: number;
  turn: number;
  plays: RevealPlay[];
  events: RevealEvent[];
}

// --- Server-side state -------------------------------------------------------------------------

export interface PickData {
  cardId: string;
  chopsticksId?: string;
  spoonId?: string;
  /** Special-order target when the normal card is a special order. */
  copyId?: string;
  useWasabi: boolean;
}

export interface PlayerState {
  id: string;
  name: string;
  hand: Card[];
  played: PlayedCard[];
  /** Desserts kept aside for game-end scoring. */
  desserts: Card[];
  score: number;
  pick: PickData | null;
  /** Points scored mid-round (uramaki races), merged into the round breakdown. */
  roundItems: ScoreItem[];
}

export type BonusAction =
  | { kind: 'chopsticks'; playerId: string; cardId: string; order: number }
  | { kind: 'spoon'; playerId: string; cardId: string; order: number; /** Announced by the spoon user once the call is under way. */ ask?: CardAsk }
  | { kind: 'menu'; playerId: string; cardId: string; order: number }
  | { kind: 'takeout'; playerId: string; cardId: string; order: number };

export type PendingChoice =
  | { kind: 'chopsticks'; playerId: string; cardId: string }
  | { kind: 'spoon'; playerId: string; cardId: string }
  | { kind: 'menu'; playerId: string; drawn: Card[] }
  | { kind: 'copy'; playerId: string; card: Card; targets: string[]; via: PlayVia }
  | { kind: 'takeout'; playerId: string; options: string[] }
  | { kind: 'give'; playerId: string; spoonUserId: string; spoon: Card; ask: CardAsk; options: Card[] };

export interface GameState {
  menu: Menu;
  phase: Phase;
  round: number;
  turn: number;
  players: PlayerState[];
  deck: Card[];
  /** Face-up discards plus cards waiting to be reshuffled for the next round. */
  discard: Card[];
  /** Dessert supply: each round shuffles its set into the deck; leftover desserts never return here. */
  dessertPile: Card[];
  /** mulberry32 state; every shuffle advances it. */
  rng: number;
  queue: BonusAction[];
  /** The bonus action under way (already taken off the queue), until the next one starts or the turn ends. */
  active: BonusAction | null;
  pending: PendingChoice | null;
  /** Uramaki places (8/5/2) already awarded this round. */
  uramakiPlaces: number;
  reveal: Reveal | null;
  roundScores: RoundScore[];
  dessertScores: PlayerScore[] | null;
  winners: string[];
}

// --- Client view ---------------------------------------------------------------------------------

export interface PublicPlayer {
  id: string;
  name: string;
  played: PlayedCard[];
  desserts: Card[];
  score: number;
  handCount: number;
  /** Draft: has committed a pick. Actions: not the player being waited on. */
  ready: boolean;
}

/** Private pending decision. Answer it with the matching action (see docs/rules-result.md). */
export type ChoiceView =
  | { kind: 'chopsticks'; options: Card[] }
  | { kind: 'spoon'; asks: CardAsk[] }
  | { kind: 'menu'; drawn: Card[]; choosable: string[] }
  | { kind: 'copy'; cardId: string; targets: PlayedCard[]; emptyWasabi: boolean }
  | { kind: 'takeout'; options: PlayedCard[] }
  | { kind: 'give'; ask: CardAsk; to: string; options: Card[] };

/** A bonus action called out in this turn's reveal (p6): who, which, and the printed number that sets its place. */
export interface BonusCall {
  kind: BonusAction['kind'];
  playerId: string;
  order: number;
  /** Spoon only, once the user has announced the card (p13). */
  ask?: CardAsk;
}

export interface GameView {
  phase: Phase;
  round: number;
  turn: number;
  totalRounds: number;
  menu: Menu;
  /** Your own hand only. */
  hand: Card[];
  players: PublicPlayer[];
  choice: ChoiceView | null;
  /** Player the actions phase is waiting on. */
  waitingFor: string | null;
  /** Bonus actions called out this turn, in the order they resolve; the first is under way. Empty while drafting. */
  calls: BonusCall[];
  /** Your committed (still retractable) draft pick card id, if any. */
  myPick: string | null;
  /** Played bonus cards you may use this turn (played on an earlier turn, face-up), lowest priority first. */
  bonuses: { chopsticks: string[]; spoon: string[] };
  /** Cards left in the face-down deck (public pile size). */
  deckCount: number;
  lastReveal: Reveal | null;
  roundScores: RoundScore[];
  /** Game-end dessert scoring, once finished. */
  dessertScores: PlayerScore[] | null;
  winners: string[];
}
