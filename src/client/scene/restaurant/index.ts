/**
 * Restaurant set dressing for the seated kaiten scene (`scene.ts` owns gameplay, animation and picking).
 */
export {
  BACK_Z, Batch, BELT_HALF, BELT_R, BELT_W, BELT_Y, canvasTex, CEILING_Y, COUNTER_INNER, COUNTER_OUTER, COUNTER_Y, FLOOR_Y,
  FRONT_Z, PALETTE, PERIMETER, recomputeLatheNormals, rng,
} from './geometry';
export { seigaiha, woodGrain } from './textures';
export { PLATTER_WELL_Y, RestaurantKit } from './kit';
export { buildLighting, createEnvironment, nightFill } from './lighting';
export { buildRoom, type LoadTexture, type RoomHandles } from './room';
export { addCaddy, addGarnish, addHotWaterTap, addOshibori, buildCounter } from './counter';
export { createAtmosphere } from './atmosphere';
