import { POST_BUDGET, POST_PATIENCE } from './constants';

const KEY = 'restaurant-post-v1';
const MAX_AGE = 30 * 60_000;

/** A tab's recent fallback survives refresh at the same drawing size. Only the
 * existing post effects are affected, never the size of the scene or canvas. */
export class PostBudget {
  private slow = 0;
  private samples = 0;
  private exhausted = false;

  restore(size: string): number {
    try {
      const [saved, when, level] = (sessionStorage.getItem(KEY) ?? '').split(':');
      const age = Date.now() - Number(when);
      if (saved === size && age >= 0 && age < MAX_AGE && /^[123]$/.test(level)) return Number(level);
    } catch { /* Storage can be disabled. */ }
    return 0;
  }

  remember(size: string, level: number): void {
    try {
      sessionStorage.setItem(KEY, [size, Date.now(), level].join(':'));
    } catch { /* Adapt in memory only. */ }
  }

  reset(): void {
    this.samples = this.slow = 0;
  }

  /** Count actual missed budgets. A single stalled upload must not poison
   * subsequent good frames, and each change gets a fresh measurement window. */
  overBudget(gap: number): boolean {
    if (this.exhausted) return false;
    if (gap > POST_BUDGET) this.slow++;
    if (++this.samples < POST_PATIENCE) return false;
    const over = this.slow >= POST_PATIENCE * 0.75;
    this.reset();
    return over;
  }

  stop(): void {
    this.exhausted = true;
  }
}

/** On this Windows adapter even the first multisampled frame backs up Chrome's GPU queue.
 * Start directly at its measured FXAA setting. Other drivers keep the normal frame budget. */
export function initialPostLevel(gl: WebGLRenderingContext, recent: number): number {
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  if (!info) return recent;
  const name = String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
  return /Intel.*UHD Graphics 620\b.*Direct3D11/i.test(name) ? 3 : recent;
}
