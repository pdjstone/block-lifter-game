// The level editor's rules: what each tool does to a level. Ported from the prototype's level designer, and like it,
// works on the v1 level format (fixed ramps in "ramps", pads in "pads"), which is what "My level" has always been
// saved as (localStorage lifterbot.level.v1, shared with the prototype). The game plays it through toV2.
import type { LevelV1 } from './core/format.ts';

export const DX = [0, 1, 0, -1], DY = [-1, 0, 1, 0];
/** default size of a level without w/h, and the largest a level can be */
export const N = 10, MAXSIZE = 20, MAXH = 5;

export type Tool = 'floor' | 'wall' | 'crate' | 'mark' | 'ramp' | 'lo' | 'hi' | 'bot' | 'spin' | 'colour' | 'rugged' | 'erase';
/** tools that place something facing the editor's direction (R turns it) */
export const DIRTOOLS: Tool[] = ['mark', 'lo', 'hi', 'ramp', 'bot'];
/** tools that, used on the side of a stack, place in the cell beside it */
export const PLACERS: Tool[] = ['wall', 'crate', 'lo', 'hi'];

type Pad = NonNullable<LevelV1['pads']>[number];
export interface Hit { x: number; y: number; side?: [number, number]; layer?: number }

/** a box code's parts: colour, base (c, aR, bR, lR, hR) and the rugged suffix r (kept through the tools' changes) */
const isRg = (c: string) => c.length > 1 && c.endsWith('r'), noRg = (c: string) => isRg(c) ? c.slice(0, -1) : c;
const codeK = (c: string) => { c = noRg(c); return c === 'w' || /^[lh]/.test(c) ? 0 : +(c[0] === 'c' ? c[1] || 0 : c[2] || 0); };
const codeBase = (c: string) => { c = noRg(c); return c[0] === 'c' ? 'c' : c.slice(0, 2); };
const withK = (b: string, k: number, rg = false) => b + (k ? k : '') + (rg ? 'r' : '');

export function floorSetOf(L: LevelV1): Set<string> {
  const w = L.w || N, h = L.h || N, f = new Set<string>();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!L.floor || (L.floor[y] || '')[x] === '#') f.add(x + ',' + y);
  return f;
}
/** store a floor set: crop to its bounding box and shift every coordinate so the corner is 0,0. Returns an error, or null. */
export function setFloor(L: LevelV1, f: Set<string>): string | null {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const k of f) { const [x, y] = k.split(',').map(Number); x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  if (w > MAXSIZE || h > MAXSIZE) return 'Levels can be up to ' + MAXSIZE + ' tiles across';
  const cells: Record<string, string[]> = {};
  for (const k in L.cells) { const [x, y] = k.split(',').map(Number); cells[(x - x0) + ',' + (y - y0)] = L.cells[k]; }
  L.cells = cells;
  L.ramps = (L.ramps || []).map(([x, y, r]) => [x - x0, y - y0, r]);
  L.pads = (L.pads || []).filter(([x, y]) => f.has(x + ',' + y)).map(([x, y, ...r]) => [x - x0, y - y0, ...r] as Pad); // a pad goes with its tile
  L.bot = [L.bot[0] - x0, L.bot[1] - y0, L.bot[2]];
  L.w = w; L.h = h;
  const rows: string[] = []; let full = true;
  for (let y = 0; y < h; y++) { let r = ''; for (let x = 0; x < w; x++) { const on = f.has((x + x0) + ',' + (y + y0)); r += on ? '#' : '.'; if (!on) full = false; } rows.push(r); }
  if (full) delete L.floor; else L.floor = rows;
  return null;
}

/** the cell a click acts on: a placing tool used on the side of a stack puts the new block in the cell beside it */
export function target(L: LevelV1, tool: Tool, c: Hit | null, erase: boolean): Hit | null {
  if (!c) return null;
  if (!c.side || erase || !PLACERS.includes(tool)) return c;
  const st = L.cells[c.x + ',' + c.y] || [], tc = st[st.length - 1];
  if ((tool === 'lo' || tool === 'hi') && tc && tc[0] === tool[0]) return c; // turns that ramp box
  const tx = c.x + c.side[0], ty = c.y + c.side[1];
  return floorSetOf(L).has(tx + ',' + ty) ? { x: tx, y: ty } : null;
}

/** use a tool on a cell (layer: which block of the stack, when a side was clicked). Changes L, and returns an error
 * (L unchanged) or a note to show. */
export function applyTool(L: LevelV1, tool: Tool, dir: number, x: number, y: number, erase: boolean, layer?: number): { err?: string; note?: string; dir?: number } {
  L.ramps ||= []; L.pads ||= [];
  const ramps = L.ramps, cells = L.cells;
  const fl = floorSetOf(L), inb = (x: number, y: number) => fl.has(x + ',' + y);
  const rampIndexAt = (x: number, y: number) => ramps.findIndex(([rx, ry, r]) => (rx === x && ry === y) || (rx + DX[r] === x && ry + DY[r] === y));
  const t = erase ? 'erase' : tool, k = x + ',' + y, st = cells[k] || [];
  const ri = rampIndexAt(x, y), tc = st[st.length - 1], sloped = !!tc && /^[lh]/.test(tc), botHere = L.bot[0] === x && L.bot[1] === y;
  let err: string | null = null, note = '', newDir: number | undefined;
  /** turn the fixed ramp at (x, y) about that cell, to the next direction clockwise that has room */
  const turnRamp = (): string | null => {
    const r = ramps[ri], up = !(r[0] === x && r[1] === y), h = (cells[x + ',' + y] || []).length; ramps.splice(ri, 1);
    const fits = (ox: number, oy: number) => { const so = cells[ox + ',' + oy] || [], to = so[so.length - 1]; return inb(ox, oy) && rampIndexAt(ox, oy) < 0 && so.length === h && !(to && /^[lh]/.test(to)) && !(L.bot[0] === ox && L.bot[1] === oy); };
    for (const j of [1, 2, 3]) { const nd = (r[2] + j) % 4, ox = up ? x - DX[nd] : x + DX[nd], oy = up ? y - DY[nd] : y + DY[nd]; if (fits(ox, oy)) { ramps.push(up ? [ox, oy, nd] : [x, y, nd]); newDir = nd; return null; } }
    ramps.splice(ri, 0, r); return 'No room to turn that ramp';
  };
  if (t !== 'floor' && !inb(x, y)) return { err: 'That cell has no floor' };
  if (t === 'ramp' && ri >= 0) {
    // the ramp tool on a ramp turns it (and the tool's facing follows)
    err = turnRamp();
  } else if ((t === 'lo' || t === 'hi') && tc && tc[0] === t[0]) {
    // a ramp box tool on the same kind of ramp box (on top) turns it
    const nd = (+tc[1] + 1) % 4; st[st.length - 1] = tc[0] + nd + tc.slice(2); newDir = nd;
  } else if (t === 'wall' && ri >= 0) {
    // a wall placed on a fixed ramp goes underneath it, raising both halves of the ramp by one
    const [rx, ry, rd] = ramps[ri], k2 = (rx + DX[rd]) + ',' + (ry + DY[rd]), a = cells[rx + ',' + ry] || [], b2 = cells[k2] || [];
    if (a.length >= MAXH || b2.length >= MAXH) err = 'Stacks go up to ' + MAXH + ' high';
    else { a.push('w'); b2.push('w'); cells[rx + ',' + ry] = a; cells[k2] = b2; }
  } else if (t === 'wall' || t === 'crate' || t === 'lo' || t === 'hi') {
    err = ri >= 0 ? "Fixed ramps can't have things on top" : sloped ? "Can't stack on a sloped top" : botHere ? 'The bot starts here. Move it first' : st.length >= MAXH ? 'Stacks go up to ' + MAXH + ' high' : null;
    if (!err) { st.push(t === 'wall' ? 'w' : t === 'crate' ? 'c' : t[0] + dir); cells[k] = st; }
  } else if (t === 'ramp') {
    // try the chosen direction first; if the upper half doesn't fit that way, use the next direction clockwise that does
    const why = (d: number) => {
      const ux = x + DX[d], uy = y + DY[d], st2 = cells[ux + ',' + uy] || [], t2 = st2[st2.length - 1];
      return !inb(ux, uy) ? 'The upper half would be off the board' : ri >= 0 || rampIndexAt(ux, uy) >= 0 ? 'Another ramp is in the way' :
        st2.length !== st.length ? 'Both ramp cells need the same stack height' : sloped || (t2 && /^[lh]/.test(t2)) ? "Can't put a ramp on a sloped top" :
        botHere || (L.bot[0] === ux && L.bot[1] === uy) ? 'The bot starts there. Move it first' : null;
    };
    err = why(dir);
    if (err && ri < 0 && !botHere && !sloped) {
      for (const j of [1, 2, 3]) { const d = (dir + j) % 4; if (!why(d)) { err = null; ramps.push([x, y, d]); newDir = d; note = 'Facing ' + 'NESW'[d] + ': the ramp had no room facing ' + 'NESW'[dir] + '.'; break; } }
    } else if (!err) ramps.push([x, y, dir]);
  } else if (t === 'mark') {
    // one tool cycles symbols: a box on top goes plain, arrow, double arrow; an empty tile goes no pad, pad, arrow pad, double-arrow pad
    if (tc && tc !== 'w' && !sloped) { const b = codeBase(tc); st[st.length - 1] = withK(b === 'c' ? 'a' + dir : b[0] === 'a' ? 'b' + b[1] : 'c', codeK(tc), isRg(tc)); }
    else if (tc && tc !== 'w') err = "Ramp boxes can't carry a symbol"; // a wall top takes a pad, which sits on the wall
    else if (ri >= 0) err = "Ramps can't have pads";
    else {
      const old = L.pads.find(p => p[0] === x && p[1] === y); L.pads = L.pads.filter(p => p !== old);
      const ok = (old && old[4]) || 0, pad = (sy: string | null, r: number): Pad => ok ? [x, y, sy, r, ok] : sy ? [x, y, sy, r] : [x, y];
      if (!old) L.pads.push([x, y]); else if (!old[2]) L.pads.push(pad('arrow', dir)); else if (old[2] === 'arrow') L.pads.push(pad('bar', old[3] || 0)); else if (ok) L.pads.push(pad(null, 0));
    }
  } else if (t === 'bot' && botHere) {
    // the bot start tool on the bot turns it
    L.bot[2] = newDir = (L.bot[2] + 1) % 4;
  } else if (t === 'bot') {
    if (ri >= 0 || sloped) err = 'The bot has to start on flat ground'; else L.bot = [x, y, dir];
  } else if (t === 'spin') {
    const pad = L.pads.find(p => p[0] === x && p[1] === y && p[2]);
    const si = layer != null && layer < st.length && /^[abhl]/.test(st[layer]) ? layer : st.length - 1, sc = st[si];
    if (sc && /^[abhl]/.test(sc)) st[si] = sc[0] + (+sc[1] + 1) % 4 + sc.slice(2);
    else if (ri >= 0) err = turnRamp(); else if (pad) pad[3] = ((pad[3] || 0) + 1) % 4;
    else if (botHere) L.bot[2] = (L.bot[2] + 1) % 4;
    else err = 'Nothing here to rotate';
  } else if (t === 'colour') {
    // cycles a box on top (or the block clicked on a stack's side), or else a pad, through orange, blue, pink and teal
    const pad = L.pads.find(p => p[0] === x && p[1] === y);
    const li = layer != null && layer < st.length ? layer : st.length - 1, lc = st[li];
    if (lc && lc !== 'w' && !/^[lh]/.test(lc)) st[li] = withK(codeBase(lc), (codeK(lc) + 1) % 4, isRg(lc));
    else if (lc && /^[lh]/.test(lc)) err = "Ramp boxes don't come in colours";
    else if (lc === 'w' && layer != null && layer < st.length - 1) err = 'Walls have no colour';
    else if (pad) {
      const kk = ((pad[4] || 0) + 1) % 4;
      if (pad.length < 4) { pad[2] = pad[2] || null; pad[3] = pad[3] || 0; }
      if (kk) pad[4] = kk; else { pad.length = 4; if (!pad[2]) pad.length = 2; }
    } else err = 'Nothing here to colour';
  } else if (t === 'rugged') {
    // makes a box on top (or the block clicked on a stack's side) rugged, or plain again
    const li = layer != null && layer < st.length ? layer : st.length - 1, lc = st[li];
    if (lc && lc !== 'w') { st[li] = isRg(lc) ? noRg(lc) : lc + 'r'; note = isRg(lc) ? 'Plain box: it can only be put down at its own level' : 'Rugged box: it can be dropped from a height'; }
    else err = 'Only boxes can be rugged';
  } else if (t === 'floor') {
    if (fl.has(k)) {
      if (st.length || ri >= 0 || botHere) err = 'Clear this cell before removing its floor';
      else if (fl.size === 1) err = "That's the last floor tile";
      else fl.delete(k);
    } else fl.add(k);
    if (!err) err = setFloor(L, fl);
  } else if (t === 'erase') {
    const padHere = L.pads.some(p => p[0] === x && p[1] === y);
    if (ri >= 0) ramps.splice(ri, 1);
    // a pad on top of a wall goes before the wall (a box sitting on a pad still goes first)
    else if (padHere && tc === 'w' && (layer == null || layer >= st.length - 1)) L.pads = L.pads.filter(p => p[0] !== x || p[1] !== y);
    else if (st.length) { if (layer != null && layer < st.length - 1) st.splice(layer, 1); else st.pop(); if (!st.length) delete cells[k]; }
    else { const n = L.pads.length; L.pads = L.pads.filter(p => p[0] !== x || p[1] !== y); if (n === L.pads.length) err = 'Nothing to erase'; }
  }
  return err ? { err } : { note, dir: newDir };
}

/** paint floor (the floor tool's drag): add or remove a set of cells, keeping any that something sits on */
export function paintFloor(L: LevelV1, add: boolean, keys: Set<string>): { err?: string; kept: number } {
  const f = floorSetOf(L), busy = new Set(Object.keys(L.cells).concat([L.bot[0] + ',' + L.bot[1]]));
  for (const r of L.ramps || []) { busy.add(r[0] + ',' + r[1]); busy.add((r[0] + DX[r[2]]) + ',' + (r[1] + DY[r[2]])); }
  let kept = 0;
  for (const k of keys) { if (add) f.add(k); else if (busy.has(k)) kept++; else if (f.size > 1) f.delete(k); }
  const err = setFloor(L, f);
  return err ? { err, kept } : { kept };
}
