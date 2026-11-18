// `pnpm exec tsx scripts/bench/look-bytes.ts`: JSON bytes of a shared look over the whole yaw/pitch grid, as sharedLook
// rounds it now and as the old `round(v / step) * step` did, and the largest difference between the two values.
import { LOOK_DOWN, LOOK_UP, SHARED_STEP, sharedLook } from '../../src/client/look';

const old = (v: number): number => Math.round(v / SHARED_STEP) * SHARED_STEP;
let before = 0, after = 0, n = 0, maxDiff = 0;
for (let yaw = -Math.PI; yaw <= Math.PI; yaw += SHARED_STEP / 3) {
  for (let pitch = -LOOK_DOWN; pitch <= LOOK_UP; pitch += SHARED_STEP / 3) {
    const now = sharedLook({ yaw, pitch }, false);
    const then = { yaw: Math.min(Math.PI, Math.max(-Math.PI, old(yaw))), pitch: Math.min(LOOK_UP, Math.max(-LOOK_DOWN, old(pitch))) };
    before += JSON.stringify(then).length;
    after += JSON.stringify(now).length;
    maxDiff = Math.max(maxDiff, Math.abs(now.yaw - then.yaw), Math.abs(now.pitch - then.pitch));
    n++;
  }
}
console.log({ looks: n, bytesBefore: +(before / n).toFixed(2), bytesAfter: +(after / n).toFixed(2), maxDiff });
