import type { Level } from './core/format.ts';

/** levels for trying things out on the test page; not part of the game */
export const TEST_LEVELS: Record<string, Level> = {
  // one crate of each colour and a pad for each, to compare crate colours on and off their pads
  colours: {
    v: 2, w: 7, h: 6, bot: [3, 3, 0], noLift: true, yaw: 45,
    tip: 'Colour test: one crate and pad of each colour',
    cells: {
      '0,1': ['c'], '2,1': ['c1'], '4,1': ['c2'], '6,1': ['c3'],
      '0,4': ['p:c'], '2,4': ['p:c1'], '4,4': ['p:c2'], '6,4': ['p:c3'],
    },
  },
};
