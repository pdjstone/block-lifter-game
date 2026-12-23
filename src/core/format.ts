// Level files. Version 2 (current) keeps everything about a cell in its stack:
//
//   {"v":2, "id", "w", "h", "floor"?, "bot":[x,y,dir], "cells":{"x,y":[codes, bottom first]},
//    "noLift"?, "yaw"?, "tip"?, "best"?, "solution"?}
//
// Cell codes: w wall · c crate · aR arrow crate · bR double-arrow crate · lR / hR movable ramp crate, lower / upper
// piece · LR / HR fixed ramp, lower / upper half · p:<crate code> pad that needs that crate. R is a direction (0 N,
// 1 E, 2 S, 3 W; for ramps, uphill); a crate's colour is an optional digit after that (0 orange, 1 blue, 2 pink, 3 teal);
// a trailing r makes any box rugged (c1r, a13r, l2r): it can be put down from a height and drops onto what's below.
// A pad sits on the walls of its cell, before any crates: ["w","p:a12","c"] is a pink arrow pad facing E on a wall,
// with an orange crate on it. "solution" is a shortest known solution as actions FBLRGTUD (see rules.ts ACODE).
//
// Version 1 (the prototype's) kept fixed ramps in "ramps":[[x,y,dir]] (the lower cell; the upper is next to it
// uphill, at the same height) and pads in "pads":[[x,y,symbol?,dir?,colour?]]. toV2 converts it; toV1 converts back
// for the prototype while it's still in use.
import { DX, DY } from './rules.ts';

export interface Level {
  v: 2;
  id?: string;
  w?: number;
  h?: number;
  floor?: string[];
  bot: [number, number, number];
  cells: Record<string, string[]>;
  noLift?: boolean;
  yaw?: number;
  tip?: string;
  best?: number;
  solution?: string;
}

export interface LevelV1 {
  v?: 1;
  id?: string;
  w?: number;
  h?: number;
  floor?: string[];
  bot: [number, number, number];
  cells: Record<string, string[]>;
  ramps?: [number, number, number][];
  pads?: [number, number, (string | null)?, number?, number?][];
  noLift?: boolean;
  yaw?: number;
  tip?: string;
  best?: number;
  solution?: string;
}

const SYM_CODE: Record<string, string> = { arrow: 'a', bar: 'b' };
const CODE_SYM: Record<string, string> = { a: 'arrow', b: 'bar' };

/** the fields in the order they're written */
const ORDER = ['id', 'v', 'w', 'h', 'floor', 'bot', 'cells', 'noLift', 'yaw', 'tip', 'best', 'solution'] as const;
function ordered(L: Record<string, unknown>): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const k of ORDER) if (L[k] !== undefined) o[k] = L[k];
  for (const k in L) if (!(k in o) && L[k] !== undefined) o[k] = L[k];
  return o;
}
/** cells sorted by row, then column, so files diff well */
function sortCells(cells: Record<string, string[]>): Record<string, string[]> {
  const key = (k: string) => { const [x, y] = k.split(',').map(Number); return y * 1000 + x; };
  return Object.fromEntries(Object.keys(cells).sort((a, b) => key(a) - key(b)).map(k => [k, cells[k]]));
}

export function isV1(L: Level | LevelV1): L is LevelV1 { return L.v !== 2; }

/** any level (v1 or v2) as v2 */
export function toV2(L: Level | LevelV1): Level {
  if (!isV1(L)) return L;
  const cells: Record<string, string[]> = {};
  for (const k in L.cells) cells[k] = [...L.cells[k]];
  const at = (x: number, y: number) => (cells[x + ',' + y] ||= []);
  const w = L.w || 10, h = L.h || 10, inGrid = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h;
  for (const [x, y, r] of L.ramps || []) {
    if (!inGrid(x, y)) continue;
    const lo = at(x, y), b = lo.length, ux = x + DX[r], uy = y + DY[r];
    lo.push('L' + r);
    if (!inGrid(ux, uy)) continue;
    const up = at(ux, uy);
    // v1 puts the upper half at the lower half's height, whatever is under it
    if (up.length !== b || up.some(c => c !== 'w')) throw new Error(`Ramp at ${x},${y}: its upper cell ${ux},${uy} isn't ${b} walls high`);
    up.push('H' + r);
  }
  for (const [x, y, s, r, k] of L.pads || []) {
    const st = at(x, y);
    let i = 0; while (st[i] === 'w') i++;
    const crate = s ? SYM_CODE[s] + (r || 0) + (k ? k : '') : 'c' + (k ? k : '');
    st.splice(i, 0, 'p:' + crate);
  }
  const { ramps, pads, ...rest } = L;
  return ordered({ ...rest, v: 2, cells: sortCells(cells) }) as unknown as Level;
}

/** a v2 level in the prototype's v1 format. Throws for fixed ramps v1 can't express (a lone half, or halves at
 * different heights). */
export function toV1(L: Level): LevelV1 {
  const cells: Record<string, string[]> = {}, ramps: [number, number, number][] = [];
  const pads: NonNullable<LevelV1['pads']> = [];
  const halves = new Map<string, { part: 'L' | 'H'; r: number; b: number }>();
  for (const k in L.cells) {
    const [x, y] = k.split(',').map(Number), st: string[] = [];
    for (const c of L.cells[k]) {
      if (c.startsWith('p:')) {
        const p = c.slice(2), k2 = (n: number) => +(p[n] || 0);
        pads.push(p[0] === 'c' ? [x, y, null, 0, k2(1)] : [x, y, CODE_SYM[p[0]], +p[1], k2(2)]);
      } else if (/^[LH]\d$/.test(c)) halves.set(k, { part: c[0] as 'L' | 'H', r: +c[1], b: st.length });
      else st.push(c);
    }
    if (st.length) cells[k] = st;
  }
  for (const [k, hf] of halves) {
    if (hf.part !== 'L') continue;
    const [x, y] = k.split(',').map(Number), uk = (x + DX[hf.r]) + ',' + (y + DY[hf.r]), up = halves.get(uk);
    const w = L.w || 10, h = L.h || 10, ux = x + DX[hf.r], uy = y + DY[hf.r];
    const offGrid = ux < 0 || uy < 0 || ux >= w || uy >= h;
    if (!offGrid && (!up || up.part !== 'H' || up.r !== hf.r || up.b !== hf.b)) throw new Error(`Fixed ramp at ${k} has no matching upper half`);
    ramps.push([x, y, hf.r]);
    halves.delete(uk);
  }
  for (const [k, hf] of halves) if (hf.part === 'H') throw new Error(`Fixed ramp upper half at ${k} has no lower half`);
  const { v, cells: _c, ...rest } = L;
  return ordered({ v: 1, ...rest, cells, ramps, pads }) as unknown as LevelV1;
}
