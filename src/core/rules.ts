// Lifter Bot game rules, with no browser code: level loading, actions, move counting, undo and the win check.
// The rules are those of docs/mechanics.md, ported from the prototype (index.html) and tested against it
// (v1/test). Keep the two in step: a level must play and score the same in both.
//
// Directions: 0 N, 1 E, 2 S, 3 W. Heights are in blocks. A cell holds a stack, bottom first, of 'w' (wall) and
// crate objects {id, s: symbol|null, r: rotation, ramp: 'lo'|'hi'|null, k: colour, rg?: rugged}. A box pulled out from under a
// wall or fixed ramp leaves an empty slot 'e' (the terrain above stays put); only a box can go back into it. The bot
// can drive into a gap of two empty slots, one above the other.

import { toV2, type Level, type LevelV1 } from './format.ts';

export type Dir = 0 | 1 | 2 | 3;
export const DX = [0, 1, 0, -1] as const, DY = [-1, 0, 1, 0] as const;
export const MAXF = 1; // the forks rise one level

export type Action = 'fwd' | 'back' | 'left' | 'right' | 'grab' | 'lift' | 'raise' | 'lower';
export const ACODE: Record<Action, string> = { fwd: 'F', back: 'B', left: 'L', right: 'R', grab: 'G', lift: 'T', raise: 'U', lower: 'D' };
export const ACTIONS = Object.keys(ACODE) as Action[];
const FROM_CODE = Object.fromEntries(ACTIONS.map(a => [ACODE[a], a])) as Record<string, Action>;

export type { Level, LevelV1 } from './format.ts';

export type Sym = 'arrow' | 'bar';
/** rg: a rugged box (any kind) can be put down from a height: it drops onto whatever is below (Paul 2026-12-23) */
export interface Crate { id: number; s: Sym | null; r: number; ramp: 'lo' | 'hi' | null; k: number; rg?: boolean }
/** a fixed ramp half (lower L, upper H) facing uphill in direction R */
export type FixedRamp = `${'L' | 'H'}${number}`;
export type Item = 'w' | 'e' | FixedRamp | Crate;
const isFixed = (t: Item | undefined): t is FixedRamp => typeof t === 'string' && (t[0] === 'L' || t[0] === 'H');
export interface State {
  x: number; y: number; z: number;
  /** facing 0 N, 1 E, 2 S, 3 W */
  d: number;
  /** facing in degrees, counted round (so turn animations go the short way): d·90 − 90 */
  ang: number;
  fork: number;
  held: Crate | null;
  /** stacks, g[y][x], bottom first */
  g: Item[][][];
  moves: number;
}
export interface Pad { x: number; y: number; s: Sym | null; r: number; k: number }
export interface RampCell { r: number; part: 0 | 1; b: number; crate: boolean }
export type Cell = [number, number];
export interface Refusal { why: string; cells: Cell[]; dir?: number; spin?: number }
export type Result = ({ ok: true; prev: State; counted: boolean }) | ({ ok: false } & Refusal);

/** 'FBLRG…' (the editor's "Copy best solution" format) to a list of actions */
export const parseSolution = (str: string): Action[] => [...str].map(c => {
  if (!FROM_CODE[c]) throw new Error('Unknown action code ' + c);
  return FROM_CODE[c];
});

export const isCrate = (t: Item | undefined | null): t is Crate => typeof t === 'object' && t !== null;

/** a cell code from the level format (see format.ts), except pads: w, LR, HR, c, cK, aR, aRK, bR, bRK, lR, hR, and
 * any box code with a trailing r for rugged (c1r, a13r, l2r) */
export function decodeCell(c: string, id: number): Item {
  if (c === 'w' || c === 'e') return c;
  if (/^[LH][0-3]$/.test(c)) return c as FixedRamp;
  const rg = c.length > 1 && c.endsWith('r');
  if (rg) c = c.slice(0, -1);
  const t: Crate = c[0] === 'c' ? { id, s: null, r: 0, ramp: null, k: +(c[1] || 0) } : {
    id, s: ({ a: 'arrow', b: 'bar' } as Record<string, Sym>)[c[0]] || null, r: +c[1],
    ramp: ({ l: 'lo', h: 'hi' } as Record<string, 'lo' | 'hi'>)[c[0]] || null, k: +(c[2] || 0),
  };
  if (rg) t.rg = true;
  return t;
}
export function encodeCell(t: Item): string {
  if (typeof t === 'string') return t;
  const rg = t.rg ? 'r' : '';
  if (t.ramp) return (t.ramp === 'lo' ? 'l' : 'h') + t.r + rg;
  const k = t.k ? String(t.k) : '';
  return (t.s === 'arrow' ? 'a' + t.r + k : t.s === 'bar' ? 'b' + t.r + k : 'c' + k) + rg;
}

/** the rules for one level. Game.state is plain data (JSON-safe), so snapshots, undo and saving are copies of it. */
export class Game {
  level: Level;
  w: number;
  h: number;
  noLift: boolean;
  floor: Set<string>;
  pads: Map<string, Pad>;
  state!: State;
  /** states before each action, for undo */
  history!: State[];
  actions!: Action[];

  /** a level in either format (v1 is converted) */
  constructor(level: Level | LevelV1) {
    this.level = level = toV2(level);
    this.w = level.w || 10;
    this.h = level.h || 10;
    this.noLift = !!level.noLift;
    this.floor = new Set();
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++)
      if (!level.floor || (level.floor[y] || '')[x] === '#') this.floor.add(x + ',' + y);
    this.pads = new Map();
    for (const key in level.cells) {
      const [x, y] = key.split(',').map(Number);
      for (const c of level.cells[key]) if (c.startsWith('p:')) {
        const t = decodeCell(c.slice(2), -1) as Crate;
        this.pads.set(key, { x, y, s: t.s, r: t.r, k: t.k });
      }
    }
    this.reset();
  }

  /** back to the level's start */
  reset() {
    const L = this.level, g: Item[][][] = [...Array(this.h)].map(() => [...Array(this.w)].map(() => []));
    let id = 0;
    for (const key in L.cells) {
      const [x, y] = key.split(',').map(Number);
      if (this.inb(x, y)) g[y][x] = L.cells[key].filter(c => !c.startsWith('p:')).map(c => decodeCell(c, /^[cabhl]/.test(c) ? id++ : -1));
    }
    const [bx, by, bd] = L.bot, bst = g[by][bx];
    // on a fixed ramp the bot stands at the ramp's foot
    const z = isFixed(bst[bst.length - 1]) ? bst.length - 1 : bst.length;
    this.state = { x: bx, y: by, z, d: bd, ang: bd * 90 - 90, fork: 0, held: null, g, moves: 0 };
    this.history = [];
    this.actions = [];
  }

  ing(x: number, y: number): boolean { return x >= 0 && y >= 0 && x < this.w && y < this.h; }
  /** on a floor tile; holes count as the edge */
  inb(x: number, y: number): boolean { return this.ing(x, y) && this.floor.has(x + ',' + y); }
  top(x: number, y: number): number { return this.state.g[y][x].length; }

  /** the ramp on top of a cell's stack: a fixed ramp half or a ramp crate ({r uphill, part 0 lower 1 upper, b foot height}) */
  rampAt(x: number, y: number): RampCell | null {
    if (!this.inb(x, y)) return null;
    const st = this.state.g[y][x], t = st[st.length - 1];
    if (isFixed(t)) return { r: +t[1], part: t[0] === 'H' ? 1 : 0, b: st.length - 1, crate: false };
    return isCrate(t) && t.ramp ? { r: t.r, part: t.ramp === 'hi' ? 1 : 0, b: st.length - 1, crate: true } : null;
  }
  /** is the top of this cell a fixed ramp */
  fixedRampAt(x: number, y: number): boolean { const st = this.state.g[y][x]; return isFixed(st[st.length - 1]); }

  /** height a carried load must clear. d: the way the load faces. A load at ramp-foot height can only be over the
   * lower half of a ramp from the front, facing uphill; from the side, or swinging in a turn (d=-1), that half counts
   * as half a level higher. */
  loadH(x: number, y: number, d = -1): number {
    if (!this.inb(x, y)) return 0;
    const R = this.rampAt(x, y);
    return R ? R.b + (R.part === 0 && d !== R.r ? 0.5 : R.part * 0.5) : this.top(x, y);
  }

  /** an empty slot (left by a box pulled out from under terrain) at whole level lvl of this cell */
  slotAt(x: number, y: number, lvl: number): boolean {
    return this.inb(x, y) && Number.isInteger(lvl) && this.state.g[y][x][lvl] === 'e';
  }
  /** a gap the bot can drive into at level lvl: two empty slots, one above the other, on something solid */
  gapAt(x: number, y: number, lvl: number): boolean {
    return this.slotAt(x, y, lvl) && this.slotAt(x, y, lvl + 1) && !this.slotAt(x, y, lvl - 1);
  }
  /** height the bot stands at over a point, when its level is z: the floor of a gap at that level, or the surface */
  botSurfaceAt(px: number, py: number, z: number): number {
    const r = Math.round(z);
    return Math.abs(z - r) < 1e-6 && this.gapAt(Math.floor(px), Math.floor(py), r) ? r : this.surfaceAt(px, py);
  }
  /** does this cell block a carried load at level lvl (a load can go into an empty slot at its level) */
  blocksLoad(x: number, y: number, lvl: number, d = -1): boolean {
    return this.loadH(x, y, d) > lvl && !this.slotAt(x, y, lvl);
  }
  /** a box at fork reach in front that can be pulled out from under a wall or fixed ramp (which stay put), or from
   * under an empty slot below one: its layer */
  slotCrate(x: number, y: number, base: number): number {
    const st = this.state.g[y][x], order = this.noLift ? [0] : [this.state.fork, 1 - this.state.fork];
    for (const f of order) {
      const i = base + f, above = st[i + 1];
      // under terrain, or under an empty slot left by a box already pulled out from under it
      if (Number.isInteger(i) && isCrate(st[i]) && (above === 'w' || above === 'e' || isFixed(above))) return i;
    }
    return -1;
  }

  /** height of a cell's edge on side m; a ramp's sides can't be crossed (null) */
  edgeH(x: number, y: number, m: number): number | null {
    const R = this.rampAt(x, y);
    if (!R) return this.top(x, y);
    return m === R.r ? R.b + (R.part + 1) * 0.5 : m === (R.r + 2) % 4 ? R.b + R.part * 0.5 : null;
  }

  /** height a carried load sits at with the forks down */
  loadBase(x: number, y: number, z: number, d: number): number {
    const R = this.rampAt(x, y);
    if (!R) return z;
    return d === R.r ? R.b + (R.part + 1) * 0.5 : d === (R.r + 2) % 4 ? R.b + R.part * 0.5 : R.b + R.part;
  }
  baseNow(): number { const S = this.state; return this.loadBase(S.x, S.y, S.z, S.d); }

  /** height of the surface under a point (for drawing the bot on a slope) */
  surfaceAt(px: number, py: number): number {
    const x = Math.floor(px), y = Math.floor(py);
    if (!this.inb(x, y)) return 0;
    const R = this.rampAt(x, y);
    if (!R) return this.top(x, y);
    const fx = px - x, fy = py - y, t = [1 - fy, fx, fy, 1 - fx][R.r];
    return R.b + R.part * 0.5 + 0.5 * Math.max(0, Math.min(1, t));
  }

  /** where a carried load at level lvl rests over a point: on the surface, or in an empty slot at its level */
  loadSurfaceAt(px: number, py: number, lvl: number): number {
    const r = Math.round(lvl);
    return Math.abs(lvl - r) < 1e-6 && this.slotAt(Math.floor(px), Math.floor(py), r) ? r : this.surfaceAt(px, py);
  }

  /** one cell in direction m from (x,y): {to:[x,y,z]} or a refusal {why, cells} */
  step(x: number, y: number, m: number, z = this.state.z): { to: [number, number, number] } | Refusal {
    const nx = x + DX[m], ny = y + DY[m];
    if (!this.inb(nx, ny)) return { why: 'edge', cells: [[nx, ny]] };
    // in a gap under terrain, the bot's level is the gap's floor, not the top of the stack
    const a = this.gapAt(x, y, z) ? z : this.edgeH(x, y, m), R = this.rampAt(nx, ny);
    if (a !== null && this.gapAt(nx, ny, a)) return { to: [nx, ny, a] }; // into a gap two slots high
    const b = this.edgeH(nx, ny, (m + 2) % 4);
    if (a === null || b === null) {
      // across a wide slope: onto the same half of a ramp beside this one (same direction and height)
      const C = this.rampAt(x, y);
      if (C && R && C.r === R.r && C.part === R.part && C.b === R.b && a === null && b === null) return { to: [nx, ny, R.b] };
      return { why: 'ramp-side', cells: [[nx, ny]] };
    }
    if (b > a) return { why: 'too-high', cells: [[nx, ny]] };
    if (b < a) return { why: 'ledge', cells: [[nx, ny]] };
    return { to: [nx, ny, R ? R.b : this.top(nx, ny)] };
  }

  /** the cells a carried load sweeps in a turn (s -1 left, 1 right) that block it */
  turnBlockers(s: number): Cell[] {
    const S = this.state, nd = (S.d + s + 4) % 4;
    const list: Cell[] = [[S.x + DX[nd], S.y + DY[nd]], [S.x + DX[S.d] + DX[nd], S.y + DY[S.d] + DY[nd]]];
    // the swing counts from the bot's level: on a ramp's upper half that's the ramp's top, on the lower half its foot.
    // From the bottom landing, a load can swing onto or off the lower half of that ramp, and across the lower half of
    // a ramp beside it.
    const R0 = this.rampAt(S.x, S.y), z = R0 ? R0.b + R0.part : S.z;
    return list.filter(([x, y]) => {
      const R = this.rampAt(x, y);
      if (!R0 && R && R.part === 0 && R.b === S.z && (x - S.x) * DX[R.r] + (y - S.y) * DY[R.r] === 1) return R.b > z + S.fork;
      return this.blocksLoad(x, y, z + S.fork);
    });
  }

  /** pick-up and put-down from a ramp only from its ends: the upper half facing uphill, the lower half facing downhill */
  rampEndOK(): boolean {
    const S = this.state, R = this.rampAt(S.x, S.y);
    return !R || (R.part === 1 && S.d === R.r) || (R.part === 0 && S.d === (R.r + 2) % 4);
  }

  /** apply an action to the state. Returns null when done, or a refusal {why, cells, dir?, spin?} and leaves the state
   * as it was. Doesn't count moves or keep history: see do(). */
  apply(a: Action): Refusal | null {
    const S = this.state, fx = S.x + DX[S.d], fy = S.y + DY[S.d];
    if (a === 'fwd' || a === 'back') {
      const k = a === 'fwd' ? 1 : -1, p = this.step(S.x, S.y, k === 1 ? S.d : (S.d + 2) % 4);
      if (!('to' in p)) return { ...p, dir: k };
      const [x, y, z] = p.to;
      if (S.held) {
        const lx = x + DX[S.d], ly = y + DY[S.d];
        if (this.blocksLoad(lx, ly, this.loadBase(x, y, z, S.d) + S.fork, S.d)) return { why: 'load-hits', cells: [[lx, ly]], dir: k };
      }
      S.x = x; S.y = y; S.z = z;
      return null;
    }
    if (a === 'left' || a === 'right') {
      const s = a === 'right' ? 1 : -1;
      if (S.held) {
        const b = this.turnBlockers(s);
        if (b.length) return { why: 'turn-blocked', cells: b, dir: 0, spin: s };
      }
      S.d = (S.d + s + 4) % 4; S.ang += s * 90;
      if (S.held) S.held.r = (S.held.r + s + 4) % 4;
      return null;
    }
    if ((a === 'lift' || a === 'raise' || a === 'lower') && this.noLift) return { why: 'no-lift', cells: [] };
    if (a === 'lift') return this.apply(S.fork ? 'lower' : 'raise');
    if (a === 'raise') {
      if (S.fork >= MAXF) return { why: 'forks-top', cells: [] };
      const lv = this.baseNow() + S.fork; // in a slot, under terrain, unless there's an empty slot above it too
      if (S.held && this.slotAt(fx, fy, lv) && !this.slotAt(fx, fy, lv + 1)) return { why: 'load-under', cells: [[fx, fy]] };
      S.fork++;
      return null;
    }
    if (a === 'lower') {
      if (S.fork <= 0) return { why: 'forks-bottom', cells: [] };
      if (S.held && this.baseNow() + S.fork - 1 < this.loadH(fx, fy, S.d) && !this.slotAt(fx, fy, this.baseNow() + S.fork - 1))
        return { why: 'load-resting', cells: [[fx, fy]] }; // (in a slot, it can lower into an empty slot below)
      S.fork--;
      return null;
    }
    if (a === 'grab') {
      if (!this.inb(fx, fy)) return { why: S.held ? 'off-edge' : 'nothing', cells: [] };
      const into = this.baseNow() + S.fork;
      // back into a slot, unless the slot below it is empty too (the box would float)
      if (S.held && this.rampEndOK() && this.slotAt(fx, fy, into) && !this.slotAt(fx, fy, into - 1)) {
        S.g[fy][fx][into] = S.held; S.held = null; return null;
      }
      if (S.held && this.slotAt(fx, fy, into)) return { why: 'too-high-to-drop', cells: [[fx, fy]] }; // the slot below is empty
      if (!S.held && this.rampEndOK()) { // pull a box out from under the terrain above it, which stays put
        const base = this.baseNow(), st = S.g[fy][fx], t = st[st.length - 1], topIn = isCrate(t) && st.length - 1 - base >= 0 && st.length - 1 - base <= MAXF;
        const slot = topIn ? -1 : this.slotCrate(fx, fy, base);
        if (slot >= 0) { S.fork = slot - base; S.held = st[slot] as Crate; st[slot] = 'e'; return null; }
      }
      if (this.fixedRampAt(fx, fy)) return { why: S.held ? 'onto-ramp' : 'fixed-ramp', cells: [[fx, fy]] };
      if (S.held && this.rampAt(fx, fy)) return { why: 'onto-slope', cells: [[fx, fy]] };
      // from a ramp only at its ends, but a rugged box can also be dropped off its side (Paul 2026-12-24)
      if (!this.rampEndOK() && !S.held?.rg) return { why: 'ramp-end', cells: [[fx, fy]] };
      const base = this.baseNow(), st = S.g[fy][fx], h = st.length, lvl = base + S.fork;
      if (S.held) {
        if (h < lvl && S.fork && h === lvl - 1) S.fork--; // put down lowers the load first when that lets it land
        else if (h < lvl && !S.held.rg) return { why: 'too-high-to-drop', cells: [[fx, fy]] }; // a rugged box drops onto what's below
        st.push(S.held); S.held = null;
        return null;
      }
      if (!h || (h <= base && !isCrate(st[h - 1]))) return { why: 'nothing', cells: [[fx, fy]] };
      if (!isCrate(st[h - 1])) return { why: 'wall', cells: [[fx, fy]] };
      const need = h - 1 - base;
      if (need < 0 || need > MAXF) return { why: 'out-of-reach', cells: [[fx, fy]] };
      if (S.fork !== need) { // pick-up raises or lowers the empty forks to the crate first
        if (this.noLift) return { why: 'out-of-reach', cells: [[fx, fy]] };
        S.fork = need;
      }
      S.held = st.pop() as Crate; // the top is a crate (checked above)
      return null;
    }
    throw new Error('Unknown action ' + a);
  }

  /** a player's action: applies it, counts it, keeps it for undo. Returns {ok:true, prev, counted} or
   * {ok:false, ...refusal}. prev is the state before, for animating from. */
  do(a: Action): Result {
    const prev = this.snapshot(), r = this.apply(a);
    if (r) { this.state = prev; return { ok: false, ...r }; }
    const counted = !!prev.held || a === 'grab';
    if (counted) this.state.moves++;
    this.history.push(prev);
    this.actions.push(a);
    return { ok: true, prev, counted };
  }

  undo(): State | null {
    if (!this.history.length) return null;
    const cur = this.state;
    this.state = this.history.pop()!;
    this.actions.pop();
    return cur;
  }

  snapshot(): State { return structuredClone(this.state); }

  /** a pad is filled when the lowest non-wall item on its cell is a crate of its colour and its symbol: a plain pad
   * takes only a plain crate (Paul 2026-12-21), a symbol pad that symbol in its orientation ('bar' accepts 180°) */
  padOK(x: number, y: number): boolean {
    const pad = this.pads.get(x + ',' + y), st = this.state.g[y][x];
    let b = 0;
    while (st[b] === 'w') b++;
    const c = st[b];
    if (!pad || !isCrate(c) || c.ramp || (c.k || 0) !== pad.k) return false;
    if (!pad.s) return !c.s;
    return c.s === pad.s && (pad.s === 'bar' ? c.r % 2 === pad.r % 2 : c.r === pad.r);
  }
  padsFilled(): number { let n = 0; for (const p of this.pads.values()) if (this.padOK(p.x, p.y)) n++; return n; }
  get won(): boolean { return this.pads.size > 0 && !this.state.held && this.padsFilled() === this.pads.size; }
}
