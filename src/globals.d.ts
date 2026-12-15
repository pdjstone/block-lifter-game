import type { Level } from './core/rules.ts';

declare global {
  interface Window {
    /** the levels, from levels/levels.js (built by npm run levels) */
    LEVELS?: (Level & { id: string })[];
    /** for tests and screenshots */
    __lb?: unknown;
  }
}
