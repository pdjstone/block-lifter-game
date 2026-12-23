// Share links: a level packed into as few bits as we can, written in URL-safe base64 after "#l=".
//
// Bits, in order (most significant bit first):
//   version 2 · width-1 5 · height-1 5 · noLift 1 · has floor mask 1 · has tip 1 · yaw: in 45° steps 3 (version 1),
//   or in 5° steps 7 (version 2, used only when the angle isn't a multiple of 45°, so those links stay as they were)
//   floor mask: width×height bits, row by row (only if some cells have no floor)
//   bot: cell index (enough bits for width×height) · facing 2
//   then for each floor cell, row by row:
//     occupied 1 — if 0, nothing else for this cell
//     pad 1 — if 1: symbol 2 (0 plain, 1 arrow, 2 double arrow) · facing 2 (only with a symbol) · colour
//     fixed ramp starting here 1 — if 1: uphill 2 (the upper half is the next cell uphill, as in the v1 format)
//     stack height 3 (0–4), then each block from the bottom: kind 3 (wall, box, arrow box, double-arrow box,
//       ramp box lower, ramp box upper) · facing 2 (all but wall and plain box) · colour (boxes). A rugged box is
//       kind 6 followed by its own kind (older links have no 6, so they read as before)
//   colour: 0 for orange, else 1 and 2 bits (1 blue, 2 pink, 3 teal)
//   tip: the rest, as UTF-8 bytes, starting on the next whole byte
import type { LevelV1 } from './core/format.ts';
import { N, floorSetOf } from './editor.ts';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const VERSION = 1, VERSION_FINE_YAW = 2;
const KINDS = ['w', 'c', 'a', 'b', 'l', 'h'], RUGGED = 6;
const SYMS = [null, 'arrow', 'bar'];
const bitsFor = (n: number) => Math.max(1, Math.ceil(Math.log2(n)));

class Bits {
  out: number[] = []; n = 0;
  put(v: number, w: number): void { for (let i = w - 1; i >= 0; i--) { if (this.n % 8 === 0) this.out.push(0); if ((v >> i) & 1) this.out[this.out.length - 1] |= 0x80 >> (this.n % 8); this.n++; } }
}
class Reader {
  n = 0; b: Uint8Array;
  constructor(b: Uint8Array) { this.b = b; }
  get(w: number): number { let v = 0; for (let i = 0; i < w; i++) { const by = this.b[this.n >> 3]; if (by === undefined) throw new Error('Level code is cut short'); v = (v << 1) | ((by >> (7 - (this.n & 7))) & 1); this.n++; } return v; }
}

export function encodeLevel(L: LevelV1): string {
  const w = L.w || N, h = L.h || N, fl = floorSetOf(L), o = new Bits();
  const colour = (k: number) => { if (k) { o.put(1, 1); o.put(k, 2); } else o.put(0, 1); };
  const tip = L.tip ? new TextEncoder().encode(L.tip) : null;
  const yaw5 = Math.round((((L.yaw ?? 45) % 360) + 360) % 360 / 5) % 72, fine = yaw5 % 9 !== 0;
  o.put(fine ? VERSION_FINE_YAW : VERSION, 2); o.put(w - 1, 5); o.put(h - 1, 5); o.put(L.noLift ? 1 : 0, 1); o.put(L.floor ? 1 : 0, 1); o.put(tip ? 1 : 0, 1);
  if (fine) o.put(yaw5, 7); else o.put(yaw5 / 9, 3);
  if (L.floor) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o.put(fl.has(x + ',' + y) ? 1 : 0, 1);
  o.put(L.bot[1] * w + L.bot[0], bitsFor(w * h)); o.put(L.bot[2] & 3, 2);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!fl.has(x + ',' + y)) continue;
    const st = L.cells[x + ',' + y] || [], pad = (L.pads || []).find(p => p[0] === x && p[1] === y), ramp = (L.ramps || []).find(r => r[0] === x && r[1] === y);
    if (!st.length && !pad && !ramp) { o.put(0, 1); continue; }
    o.put(1, 1);
    o.put(pad ? 1 : 0, 1);
    if (pad) { const s = SYMS.indexOf(pad[2] || null); o.put(s, 2); if (s) o.put((pad[3] || 0) & 3, 2); colour(pad[4] || 0); }
    o.put(ramp ? 1 : 0, 1);
    if (ramp) o.put(ramp[2] & 3, 2);
    o.put(st.length, 3);
    for (let c of st) {
      if (c.length > 1 && c.endsWith('r')) { o.put(RUGGED, 3); c = c.slice(0, -1); }
      const k = KINDS.indexOf(c[0]); if (k < 0) throw new Error('Unknown block ' + c);
      o.put(k, 3);
      if (k >= 2) o.put(+c[1] & 3, 2);
      if (k >= 1 && k <= 3) colour(+(c[k === 1 ? 1 : 2] || 0));
    }
  }
  const bytes = tip ? [...o.out, ...tip] : o.out;
  // base64url, no padding
  let s = '', acc = 0, nb = 0;
  for (const by of bytes) { acc = (acc << 8) | by; nb += 8; while (nb >= 6) { nb -= 6; s += B64[(acc >> nb) & 63]; } acc &= (1 << nb) - 1; }
  if (nb) s += B64[(acc << (6 - nb)) & 63];
  return s;
}

export function decodeLevel(code: string): LevelV1 {
  const bytes: number[] = []; let acc = 0, nb = 0;
  for (const ch of code.trim()) { const v = B64.indexOf(ch); if (v < 0) throw new Error('Not a level code'); acc = (acc << 6) | v; nb += 6; if (nb >= 8) { nb -= 8; bytes.push((acc >> nb) & 255); acc &= (1 << nb) - 1; } }
  const r = new Reader(new Uint8Array(bytes));
  const ver = r.get(2);
  if (ver !== VERSION && ver !== VERSION_FINE_YAW) throw new Error('Unknown level code version');
  const w = r.get(5) + 1, h = r.get(5) + 1, noLift = r.get(1), hasMask = r.get(1), hasTip = r.get(1);
  const yaw = ver === VERSION_FINE_YAW ? r.get(7) * 5 : r.get(3) * 45;
  if (w > 20 || h > 20) throw new Error('Level too big');
  const L: LevelV1 = { v: 1, w, h, bot: [0, 0, 0], cells: {}, ramps: [], pads: [], yaw };
  if (noLift) L.noLift = true;
  const on = new Set<string>();
  if (hasMask) {
    const rows: string[] = [];
    for (let y = 0; y < h; y++) { let row = ''; for (let x = 0; x < w; x++) { const b = r.get(1); row += b ? '#' : '.'; if (b) on.add(x + ',' + y); } rows.push(row); }
    L.floor = rows;
  } else for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) on.add(x + ',' + y);
  const bi = r.get(bitsFor(w * h)); L.bot = [bi % w, Math.floor(bi / w), r.get(2)];
  const colour = () => r.get(1) ? r.get(2) : 0, kk = (k: number) => k ? String(k) : '';
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!on.has(x + ',' + y) || !r.get(1)) continue;
    if (r.get(1)) {
      const s = r.get(2), d = s ? r.get(2) : 0, k = colour();
      L.pads!.push(k ? [x, y, SYMS[s] ?? null, d, k] : s ? [x, y, SYMS[s] ?? null, d] : [x, y]);
    }
    if (r.get(1)) L.ramps!.push([x, y, r.get(2)]);
    const n = r.get(3), st: string[] = [];
    for (let i = 0; i < n; i++) {
      let k = r.get(3); const rg = k === RUGGED; if (rg) k = r.get(3);
      const K = KINDS[k]; if (!K || (rg && !k)) throw new Error('Bad block');
      const d = k >= 2 ? r.get(2) : 0, c = k >= 1 && k <= 3 ? colour() : 0;
      st.push((k === 0 ? 'w' : k === 1 ? 'c' + kk(c) : k <= 3 ? K + d + kk(c) : K + d) + (rg ? 'r' : ''));
    }
    if (st.length) L.cells[x + ',' + y] = st;
  }
  if (hasTip) { const rest = bytes.slice(Math.ceil(r.n / 8)); const t = new TextDecoder().decode(new Uint8Array(rest)).trim(); if (t) L.tip = t; }
  return L;
}

/** the level code in a link or bare code, if there is one */
export function codeFrom(text: string): string | null {
  const m = text.trim().match(/(?:#|[?&])l=([A-Za-z0-9_-]+)/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{4,}$/.test(text.trim()) ? text.trim() : null;
}

/* A solution can ride along after the level: "#l=<level>&s=<solution>". Each action is 3 bits, in the order of
 * ACODE (F B L R G T U D), two to a base64url character; the first character is the count mod 2, so an odd count
 * drops the last half character. */
const ACTS = 'FBLRGTUD';
export function encodeSolution(sol: string): string {
  let s = String(sol.length % 2);
  for (let i = 0; i < sol.length; i += 2) {
    const a = ACTS.indexOf(sol[i]), b = i + 1 < sol.length ? ACTS.indexOf(sol[i + 1]) : 0;
    if (a < 0 || b < 0) throw new Error('Bad action');
    s += B64[(a << 3) | b];
  }
  return s;
}
export function decodeSolution(code: string): string {
  const odd = code[0] === '1';
  let s = '';
  for (const ch of code.slice(1)) { const v = B64.indexOf(ch); if (v < 0) throw new Error('Not a solution code'); s += ACTS[v >> 3] + ACTS[v & 7]; }
  return odd ? s.slice(0, -1) : s;
}
/** the solution code in a link, if there is one */
export const solutionFrom = (text: string): string | null => text.match(/[#?&]s=([01][A-Za-z0-9_-]*)/)?.[1] ?? null;
