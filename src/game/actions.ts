import { z } from 'zod';
import { DISH_KEYS } from './catalog';

const cardId = z.string().min(1).max(64);
const ask = z.strictObject({ type: z.enum(DISH_KEYS), variant: z.number().int().optional() });

/**
 * Every payload a client may send to `act`. Draft phase: pick / unpick. Actions phase: answer the
 * private `choice` from GameView with chopsticks / spoon / menu / copy / takeout / give.
 * See docs/rules-result.md.
 */
export const actionSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('pick'),
    /** Exactly one card: the card you play normally this turn. */
    cardIds: z.tuple([cardId]),
    /** Call out "chopsticks!": id of a played chopsticks (GameView.bonuses.chopsticks). The second card is chosen later. */
    chopsticksId: cardId.optional(),
    /** Call out "spoon!": id of a played spoon (GameView.bonuses.spoon). The card to ask for is chosen later. */
    spoonId: cardId.optional(),
    /** Required when `cardIds[0]` is a special order and you already played cards: the card it points at. */
    copyId: cardId.optional(),
    /** Special order copying a nigiri: sit on your empty wasabi (default true). */
    useWasabi: z.boolean().optional(),
  }),
  z.strictObject({ type: z.literal('unpick') }),
  /** Answer choice.kind === 'chopsticks': the second card from your hand to play now. */
  z.strictObject({ type: z.literal('chopsticks'), cardId }),
  /** Answer choice.kind === 'spoon': announce the card you want (omit variant for the card type in general). */
  z.strictObject({ type: z.literal('spoon'), ask }),
  /** Answer choice.kind === 'menu': the one card to play (not a menu). */
  z.strictObject({ type: z.literal('menu'), cardId }),
  /** Answer choice.kind === 'copy': which played card the special order copies. */
  z.strictObject({ type: z.literal('copy'), cardId, useWasabi: z.boolean().optional() }),
  /** Answer choice.kind === 'takeout': played cards to flip face-down (may be empty). */
  z.strictObject({ type: z.literal('takeout'), cardIds: z.array(cardId).max(200) }),
  /** Answer choice.kind === 'give': which card to hand over to the spoon player. */
  z.strictObject({ type: z.literal('give'), cardId }),
]);

export type Action = z.infer<typeof actionSchema>;
export type PickAction = Extract<Action, { type: 'pick' }>;
