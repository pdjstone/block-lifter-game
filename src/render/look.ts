// The v1 look ("Mix", chosen from the style test): solid matte crates and a white bot under soft light, on a dark metal
// floor and walls with cyan trim; pads and ramp strips glow, and bloom picks up only the glowing parts.
// Materials, textures and models live here; view.js places and animates them.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Crate, Pad } from '../core/rules.ts';

export const HU = 0.7;
/** stencil value written by the bot and the crate it carries; everything else writes 0 */
export const BOT_STENCIL = 1; // height of one block (blocks are drawn at 70% height, as in the prototype)

export const LOOK = {
  bg: ['#222a3a', '#0c0f17'],
  floor: '#323a4b', plinth: '#141821', wall: '#4e586b', wallTop: '#3e4759', ramp: '#5a6478', stripe: '#16c9bd',
  // crate colours: orange (default), blue, pink, teal. [top, sides]
  crates: [['#ff9a4d', '#e8670f'], ['#6fa6ff', '#3a7bff'], ['#f07ce6', '#cf33c6'], ['#5fd8cb', '#1fb5a6']] as [string, string][],
  /** the same crates on their pads (orange turns gold), and how strongly they glow there */
  cratesOn: [['#ffd36b', '#ffc44d'], ['#6fa6ff', '#3a7bff'], ['#f07ce6', '#cf33c6'], ['#5fd8cb', '#1fb5a6']] as [string, string][],
  onGlow: 0.22,
  pad: ['#ffcc55', '#5b9bff', '#ff5cdc', '#3cf5dc'],
  bot: { shell: '#c9ced6', dark: '#2b3038', eye: '#16c9bd', glass: '#1a2026' },
  left: '#22b357', right: '#9a5cf5', // turn colours (eyes, light blades, turn buttons)
  flash: '#e5484d',
  round: 0.05,
  light: { hemi: 0.75, sun: 1.9, env: 0.5, exp: 1 },
  /** only things marked with glow() bloom, each in its own colour (selective bloom) */
  /** bot arm style: c light blades (Paul's pick, 2026-12-15); mast (forklift), a side sleeves, b collar kept for now */
  arms: 'c' as 'mast' | 'a' | 'b' | 'c',
  /** bot body: d (Paul's pick, 2026-12-17) = round bot with green/purple eyes on a black face; now, a bold band,
   * b rover, c hover drone kept for now */
  botStyle: 'd' as 'now' | 'a' | 'b' | 'c' | 'd',
  /** texture on the bot's eyes (Paul chose the shadow mask, 2026-12-17): plain, round LEDs, square LED pixels, CRT scanlines, CRT shadow mask */
  /** the little figures that float up out of opened crates (off for now: Paul, 2026-12-17) */
  figures: false,
  eyeTex: 'mask' as 'none' | 'led' | 'grid' | 'scan' | 'mask',
  bloom: { strength: 0.6, radius: 0.45, halo: 0.45 },
  line: 'rgba(0,0,0,.16)', lineW: 5,
};

/** mark a material as glowing: the bloom pass draws it as it is (true), or as a flat colour (c, scaled by i);
 * kept in userData as plain data so material copies keep it */
export type Glow = true | { c: string; i: number };
export function glow<T extends THREE.Material>(m: T, g: Glow = true): T { m.userData.glow = g; return m; }

export interface MatOpts { rough?: number; metal?: number; map?: THREE.Texture | null; emissive?: THREE.ColorRepresentation; ei?: number; emap?: THREE.Texture | null; toneMapped?: boolean }
export const mat = (col: THREE.ColorRepresentation, o: MatOpts = {}): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({
  color: col, roughness: o.rough ?? 0.62, metalness: o.metal ?? 0, map: o.map || null,
  emissive: o.emissive || 0, emissiveIntensity: o.ei ?? 1, emissiveMap: o.emap || null, toneMapped: o.toneMapped ?? true,
});

/* ---------- canvas textures ---------- */
const texCache = new Map<string, THREE.CanvasTexture>();
export function canvasTex(key: string, draw: (g: CanvasRenderingContext2D, size: number) => void, size = 256): THREE.CanvasTexture {
  const hit = texCache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  texCache.set(key, t);
  return t;
}
/** a symbol pointing up (north): arrow, or bar = double-headed arrow */
export function symbolPath(g: CanvasRenderingContext2D, s: number, kind: string): void {
  const m = s / 2, p = kind === 'bar'
    ? [[0, -.36], [.2, -.12], [.08, -.12], [.08, .12], [.2, .12], [0, .36], [-.2, .12], [-.08, .12], [-.08, -.12], [-.2, -.12]]
    : [[0, -.34], [.24, -.06], [.09, -.06], [.09, .3], [-.09, .3], [-.09, -.06], [-.24, -.06]];
  g.beginPath();
  p.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](m + x * s, m + y * s));
  g.closePath();
}
function faceTex(base: string, sym?: string | null, rugged = false): THREE.CanvasTexture {
  return canvasTex(['face', base, sym, rugged].join(), (g, s) => {
    g.fillStyle = base; g.fillRect(0, 0, s, s);
    if (rugged) { // a flight case: a regular dimpled panel inside a darker edge trim, no panel line
      dimples(g, s, (x, y, r) => {
        const d = g.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
        d.addColorStop(0, 'rgba(0,0,0,.26)'); d.addColorStop(0.75, 'rgba(0,0,0,.1)'); d.addColorStop(1, 'rgba(255,255,255,.12)');
        g.fillStyle = d; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
      });
      g.strokeStyle = shade(base, -0.35); g.lineWidth = s * 0.07; g.strokeRect(s * 0.035, s * 0.035, s * 0.93, s * 0.93);
    } else { g.strokeStyle = LOOK.line; g.lineWidth = LOOK.lineW; g.strokeRect(s * .18, s * .18, s * .64, s * .64); }
    if (sym) { symbolPath(g, s, sym); g.fillStyle = shade(base, -0.8); g.fill(); } // a darker shade of the box's own colour
  });
}
/** a small repeatable random sequence (so textures look the same every load) */
function seeded(n: number): () => number { let a = n >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/** a regular grid of dimples, alternate rows offset half a step (draw gets each centre and radius) */
function dimples(g: CanvasRenderingContext2D, s: number, draw: (x: number, y: number, r: number) => void): void {
  const n = 10, step = s / n, r = step * 0.33;
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) draw((i + (j % 2 ? 0.5 : 0)) * step, (j + 0.5) * step * 0.95, r);
}
/** the rugged surface's dimples, as a grey height map (dark = low) */
function ruggedBump(): THREE.CanvasTexture {
  const t = canvasTex('rugbump2', (g, s) => {
    g.fillStyle = '#a0a0a0'; g.fillRect(0, 0, s, s);
    dimples(g, s, (x, y, r) => { const d = g.createRadialGradient(x, y, 0, x, y, r); d.addColorStop(0, '#202020'); d.addColorStop(1, '#a0a0a0'); g.fillStyle = d; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); });
  });
  t.colorSpace = THREE.NoColorSpace;
  return t;
}
/** rugged boxes' dark rubber corner pads */
const padM = () => M('rugpad', () => mat('#1b1d23', { rough: 0.9 }));
const PAD_T = 0.085, PAD_A = 0.2, PAD_OUT = 0.014;
/** a corner guard where three edges meet, like a flight case's: a rounded knuckle on the corner (cx, cy, cz) with an arm
 * along each edge, inwards (sy: +1 when the box is above the corner, -1 below). Arms: which edges get one (a sloped
 * top's corner has no arm along the slope). */
function cornerPad(cx: number, cy: number, cz: number, sy: number, arms = 'xyz'): THREE.Group {
  const g = new THREE.Group(), sx = -Math.sign(cx), sz = -Math.sign(cz), o = PAD_OUT, T = PAD_T, A = PAD_A;
  const at = (w: number, h: number, d: number, r: number) => { const m = mesh(rbox(w, h, d, r), padM()); m.position.set(cx + sx * (w / 2 - o), cy + sy * (h / 2 - o), cz + sz * (d / 2 - o)); g.add(m); };
  const K = T + 0.035;
  at(K, K, K, 0.035); // the knuckle
  if (arms.includes('x')) at(A, T, T, 0.025);
  if (arms.includes('y')) at(T, A, T, 0.025);
  if (arms.includes('z')) at(T, T, A, 0.025);
  return g;
}

/* ---------- shared materials and geometry ---------- */
type Mat = THREE.Material | THREE.Material[];
const matCache = new Map<string, unknown>();
/** a material (or anything) made once per key */
export function M<T>(key: string, fn: () => T): T { if (!matCache.has(key)) matCache.set(key, fn()); return matCache.get(key) as T; }
const geoCache = new Map<string, THREE.BufferGeometry>();
export function rbox(w: number, h: number, d: number, r: number): THREE.BufferGeometry {
  const k = [w, h, d, r].join();
  if (!geoCache.has(k)) geoCache.set(k, r > 0 ? new RoundedBoxGeometry(w, h, d, 3, r) : new THREE.BoxGeometry(w, h, d));
  return geoCache.get(k)!;
}
export function mesh(geo: THREE.BufferGeometry, material?: Mat, cast = true, recv = true): THREE.Mesh {
  const m = new THREE.Mesh(geo, material); m.castShadow = cast; m.receiveShadow = recv; return m;
}

/** crate materials: sides, and a top with the crate's symbol pointing north (the mesh turns to the crate's rotation) */
/* ---------- crate colour options (Paul is choosing, 2026-12-15) ---------- */
const shade = (col: string, f: number) => '#' + new THREE.Color(col).lerp(new THREE.Color(f < 0 ? '#000000' : '#ffffff'), Math.abs(f)).getHexString();
const BASE = LOOK.crates.map(p => [...p] as [string, string]), GOLD = LOOK.cratesOn[0];
/** the palettes to compare: off-pad colours (orange unchanged), on-pad colours and glow */
export const PALETTES: Record<string, { name: string; off: [string, string][]; on: [string, string][]; glow: number }> = {
  now: { name: 'Now', off: BASE, on: [GOLD, ...BASE.slice(1)], glow: 0.22 },
  a: { name: 'A: darker, glows today\'s colours', off: BASE.map((p, k) => k ? p.map(c => shade(c, -0.3)) as [string, string] : p), on: [GOLD, ...BASE.slice(1)], glow: 0.35 },
  b: { name: 'B: darker, glows pastel', off: BASE.map((p, k) => k ? p.map(c => shade(c, -0.3)) as [string, string] : p), on: [GOLD, ...BASE.slice(1).map(p => p.map(c => shade(c, 0.35)) as [string, string])], glow: 0.3 },
  c: { name: 'C: deep, glows bright', off: BASE.map((p, k) => k ? p.map(c => shade(c, -0.45)) as [string, string] : p), on: [GOLD, ...BASE.slice(1).map(p => p.map(c => shade(c, 0.15)) as [string, string])], glow: 0.5 },
  d: { name: 'D: like C, glow keeps colour', off: BASE.map((p, k) => k ? p.map(c => shade(c, -0.45)) as [string, string] : p), on: [GOLD, ...BASE.slice(1)], glow: 0.2 },
};
let paletteVersion = 0;
export function usePalette(key: string): void {
  const p = PALETTES[key] || PALETTES.now;
  LOOK.crates = p.off; LOOK.cratesOn = p.on; LOOK.onGlow = p.glow; paletteVersion++;
}

export function crateMats(c: Pick<Crate, 'k' | 's' | 'rg'>, on: boolean): THREE.Material[] {
  return M(['crate', c.k, c.s, on, !!c.rg, paletteVersion].join(), () => {
    const k = c.k || 0, rg = !!c.rg;
    const rough = (m: THREE.MeshStandardMaterial) => { if (rg) { m.bumpMap = ruggedBump(); m.bumpScale = 0.8; m.roughness = 0.75; } return m; };
    if (!on) {
      const [light, mid] = LOOK.crates[k];
      const side = rough(mat('#ffffff', { map: faceTex(mid, null, rg) })), top = rough(mat('#ffffff', { map: faceTex(light, c.s, rg) }));
      return [side, side, top, side, side, side];
    }
    // on its pad a crate lights up (orange turns gold, the others keep their colour) and gets a halo in its colour;
    // the halo is scaled by brightness, so dark blue and pink get as much of one as gold
    const [light, mid] = LOOK.cratesOn[k], ei = LOOK.onGlow;
    const lum = (c: string) => { const v = new THREE.Color(c); return 0.2126 * v.r + 0.7152 * v.g + 0.0722 * v.b; };
    const halo: Glow = { c: mid, i: Math.min(6, LOOK.bloom.halo / lum(mid)) };
    const side = glow(rough(mat('#ffffff', { map: faceTex(mid, null, rg), emissive: mid, ei })), halo), top = glow(rough(mat('#ffffff', { map: faceTex(light, c.s, rg), emissive: mid, ei })), halo);
    return [side, side, top, side, side, side];
  });
}

/** a prism from a side profile [[along, up]...] (along runs uphill, north), extruded across */
export function prism(profile: [number, number][], width: number, material: Mat): THREE.Mesh {
  const sh = new THREE.Shape(profile.map(([a, u]) => new THREE.Vector2(a, u)));
  const geo = new THREE.ExtrudeGeometry(sh, { depth: width, bevelEnabled: false });
  geo.translate(0, 0, -width / 2);
  geo.rotateY(Math.PI / 2); // +x (along) to -z (north)
  return mesh(geo, material);
}

/* ---------- models (each faces north; turn with rotation.y = -r·π/2) ---------- */
export function crateModel(c: Crate): THREE.Group {
  const g = new THREE.Group();
  if (c.ramp) {
    const lo = c.ramp === 'lo', h0 = lo ? 0 : HU * .5, col = LOOK.crates[c.k || 0];
    const prof: [number, number][] = lo ? [[-.45, 0], [.45, 0], [.45, HU * .5]] : [[-.45, 0], [.45, 0], [.45, HU], [-.45, HU * .5]];
    g.add(prism(prof, 0.9, M('rampcrate' + c.k + !!c.rg, () => { const m = mat(col[1], { rough: c.rg ? 0.75 : 0.6 }); if (c.rg) { m.bumpMap = ruggedBump(); m.bumpScale = 0.8; } return m; })));
    if (c.rg) { // pads on each corner: four at the foot, and at the top of each end
      const p = 0.45, hN = lo ? HU * .5 : HU, hS = lo ? 0 : HU * .5;
      for (const x of [-p, p]) {
        g.add(cornerPad(x, 0, -p, 1)); g.add(cornerPad(x, 0, p, 1, hS ? 'xyz' : 'xz'));
        g.add(cornerPad(x, hN, -p, -1, 'xy')); // the high (north) end
        if (hS) g.add(cornerPad(x, hS, p, -1, 'xy'));
      }
    }
    const ang = Math.atan2(HU * .5, 0.9), sm = M('rcstripe' + c.k, () => mat(col[0]));
    for (const a of [-.2, .2]) {
      const bar = mesh(new THREE.BoxGeometry(0.6, 0.02, 0.05), sm, false, false);
      bar.position.set(0, h0 + (a + .45) / .9 * HU * .5 + 0.012, -a); bar.rotation.x = ang; g.add(bar);
    }
    return g;
  }
  const s = 0.9, box = mesh(rbox(s, HU * s, s, LOOK.round), crateMats(c, false));
  box.position.y = HU / 2;
  g.add(box);
  if (c.rg) { // dark padded corners, like a flight case
    const p = s / 2, y0 = HU / 2 - HU * s / 2, y1 = HU / 2 + HU * s / 2;
    for (const x of [-p, p]) for (const z of [-p, p]) { g.add(cornerPad(x, y0, z, 1)); g.add(cornerPad(x, y1, z, -1)); }
  }
  g.userData.box = box;
  return g;
}

export function floorTile(): THREE.Group {
  const tile = mesh(rbox(0.98, 0.16, 0.98, 0.01), M('floor', () => mat('#ffffff', {
    map: canvasTex('floor', (g, s) => { g.fillStyle = LOOK.floor; g.fillRect(0, 0, s, s); g.strokeStyle = '#0b0e15'; g.lineWidth = 6; g.strokeRect(3, 3, s - 6, s - 6); }),
    emap: canvasTex('floorE', (g, s) => {
      g.fillStyle = '#000'; g.fillRect(0, 0, s, s); g.strokeStyle = '#11606a'; g.lineWidth = 3; g.strokeRect(5, 5, s - 10, s - 10);
      g.fillStyle = '#1b8f98'; for (const [a, b] of [[5, 5], [s - 5, 5], [5, s - 5], [s - 5, s - 5]]) g.fillRect(a - 7, b - 7, 14, 14);
    }),
    emissive: '#ffffff', ei: 0.5, rough: 0.5, metal: 0.4,
  })), false, true);
  tile.position.y = -0.08;
  const pl = mesh(rbox(1, 0.34, 1, 0), M('plinth', () => mat(LOOK.plinth, { rough: 0.9 })), false, false);
  pl.position.y = -0.33;
  const g = new THREE.Group(); g.add(tile, pl);
  return g;
}

/** a column of n wall blocks. same: which neighbours' walls end at the same height (bits 1 north, 2 east, 4 south,
 * 8 west; 16 NE, 32 SE, 64 SW, 128 NW), so the cyan trim traces the outline of the whole wall top at that level.
 * occ[j]: which neighbours have a wall at the column's block j (same bits), so a face only shows a corner line at
 * a height where it really turns a corner, not where it carries on into a lower or taller wall beside it */
export function wallModel(n: number, same = 0, occ: number[] = []): THREE.Group {
  const top = M('wallTop' + same, () => mat('#ffffff', {
    // a dark joint, like the floor's, along each edge where another wall top of the same height carries on
    map: canvasTex('wallT' + (same & 15), (g, z) => {
      g.fillStyle = LOOK.wallTop; g.fillRect(0, 0, z, z); g.fillStyle = '#0b0e15';
      if (same & 1) g.fillRect(0, 0, z, 3);
      if (same & 2) g.fillRect(z - 3, 0, 3, z);
      if (same & 4) g.fillRect(0, z - 3, z, 3);
      if (same & 8) g.fillRect(0, 0, 3, z);
    }),
    emap: canvasTex('wallTE' + same, (g, z) => {
      g.fillStyle = '#000'; g.fillRect(0, 0, z, z); g.fillStyle = '#0f6e78';
      const a = 4, b = 12, open = (d: number) => !(same & (1 << (d & 3))); // a side with no same-height wall beside it
      // a strip along each open side, stopping at the strip of an open side next to it
      for (let d = 0; d < 4; d++) {
        if (!open(d)) continue;
        const s0 = open(d + 3) ? a : 0, s1 = open(d + 1) ? z - a : z;
        if (d === 0) g.fillRect(s0, a, s1 - s0, b - a);
        if (d === 1) g.fillRect(z - b, s0, b - a, s1 - s0);
        if (d === 2) g.fillRect(z - s1, z - b, s1 - s0, b - a);
        if (d === 3) g.fillRect(a, z - s1, b - a, s1 - s0);
      }
      // an inside corner: both sides walled but not the diagonal, so the outline turns the corner here
      ([[0, 1, 1, 0], [1, 2, 1, 1], [2, 3, 0, 1], [3, 0, 0, 0]] as const).forEach(([d0, d1, r, bt], i) => {
        if (open(d0) || open(d1) || (same & (16 << i))) return;
        g.fillRect(r ? z - b : 0, bt ? z - b : a, b, b - a);
        g.fillRect(r ? z - b : a, bt ? z - b : 0, b - a, b);
      });
    }),
    emissive: '#ffffff', ei: 0.7, metal: 0.6, rough: 0.4,
  }));
  // a wall side: cyan trim along its top unless a same-height wall stands against it (then it's hidden anyway), and a
  // faint lighter line down each end that is a corner of the wall, so the shape still reads without per-block joins
  const sideM = (trim: boolean, l: boolean, r: boolean) => M(`wallSide${+trim}${+l}${+r}`, () => mat('#ffffff', {
    map: canvasTex(`wall${+l}${+r}`, (g, z) => {
      g.fillStyle = LOOK.wall; g.fillRect(0, 0, z, z); g.fillStyle = '#6b768c';
      if (l) g.fillRect(0, 0, 4, z);
      if (r) g.fillRect(z - 4, 0, 4, z);
    }),
    emap: canvasTex(`wallE${+trim}`, (g, z) => { g.fillStyle = '#000'; g.fillRect(0, 0, z, z); g.fillStyle = '#0f6e78'; if (trim) g.fillRect(0, 0, z, 5); }),
    emissive: '#ffffff', ei: 0.7, metal: 0.6, rough: 0.4,
  }));
  // one block per level, square-edged, so walls side by side or stacked read as one solid face with no joins
  const col = new THREE.Group(), geo = rbox(1, HU, 1, 0), hidden = sideM(false, false, false);
  for (let j = 0; j < n; j++) {
    const o = occ[j] ?? 0, last = j === n - 1;
    // does the face carry on into the next wall along at this level (that wall's face on the same side is open too)?
    const on = (bit: number, diag: number) => !!(o & bit) && !(o & diag);
    // faces: east, west, top, bottom, south, north; each face's texture runs left to right as seen from outside.
    // only the top block's faces carry the trim
    const face = (bit: number, l: boolean, r: boolean) => sideM(last && !(same & bit), !l, !r);
    const m = mesh(geo, [
      face(2, on(4, 32), on(1, 16)), face(8, on(1, 128), on(4, 64)), last ? top : hidden, hidden,
      face(4, on(8, 64), on(2, 32)), face(1, on(2, 16), on(8, 128)),
    ]);
    m.position.y = (j + 0.5) * HU;
    col.add(m);
  }
  return col;
}

/** half of a fixed ramp (part 0 lower, 1 upper), one cell, rising north: a whole ramp is two cells long and one
 * block high */
export function rampHalfModel(part: 0 | 1): THREE.Group {
  const g = new THREE.Group(), h0 = part * HU / 2;
  const prof: [number, number][] = part ? [[-.5, 0], [.5, 0], [.5, HU], [-.5, HU / 2]] : [[-.5, 0], [.5, 0], [.5, HU / 2]];
  g.add(prism(prof.map(([a, u]) => [a * 0.999, u]), 0.98, M('ramp', () => mat(LOOK.ramp, { rough: 0.7, metal: 0.5 }))));
  const ang = Math.atan2(HU, 2), sm = M('stripe', () => glow(mat(LOOK.stripe, { emissive: LOOK.stripe, ei: 1.2 })));
  for (let i = 0; i < 3; i++) { // three glowing strips across each half
    const a = -0.333 + i * 0.333, bar = mesh(new THREE.BoxGeometry(0.66, 0.02, 0.06), sm, false, false);
    bar.position.set(0, h0 + (a + 0.5) / 2 * HU + 0.012, -a); bar.rotation.x = ang; g.add(bar);
  }
  return g;
}

export function padModel(p: Pad): THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
  const col = LOOK.pad[p.k || 0];
  const t = canvasTex(['pad', p.s, col].join(), (g, s) => {
    g.clearRect(0, 0, s, s); g.strokeStyle = col; g.fillStyle = col; g.shadowColor = col; g.shadowBlur = 10;
    if (p.s) { symbolPath(g, s, p.s); g.fill(); } // the symbol, solid
    g.beginPath(); g.lineWidth = s * (p.s ? .035 : .07); g.arc(s / 2, s / 2, s * (p.s ? .44 : .33), 0, 7); g.stroke();
  });
  const material = glow(new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, toneMapped: false, color: new THREE.Color(1.35, 1.35, 1.35) }));
  const pm = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.92), material);
  pm.rotation.x = -Math.PI / 2; pm.rotation.z = -(p.r || 0) * Math.PI / 2;
  pm.renderOrder = 2;
  return pm;
}

/** the lifter bot, facing north. turn: everything that turns; body: the capsule (bobs); carriage: forks (rise) */
export interface Bot {
  /** how open the eyes are (1 open, about 0 shut; left, and right if different), for designs whose eyes can blink that way */
  setEyes(open: number, right?: number): void;
  root: THREE.Group; turn: THREE.Group; body: THREE.Group; head: THREE.Group; carriage: THREE.Group; arms: THREE.Group; pods: THREE.Group; podSides: THREE.Group[]; armBacks: THREE.Mesh[]; load: THREE.Group;
  eyes: THREE.Group; lights: THREE.MeshStandardMaterial[]; eyeM: THREE.MeshStandardMaterial;
  /** the see-through outline, shown while something hides the bot */
  ghost: THREE.MeshBasicMaterial;
  /** the eyes in the see-through outline, a second layer of it, so you can tell which way the bot faces (opacity set by view.ts) */
  ghostEyes: THREE.MeshBasicMaterial;
}
/** the eye textures: one cell of a repeating pattern, white where lit; PITCH is one cell's size on the eye (world units) */
const EYE_PITCH: Record<string, [number, number]> = { led: [0.034, 0.034], grid: [0.03, 0.03], scan: [1, 0.022], mask: [0.03, 0.052] };
function eyeTex(kind: string): THREE.Texture | null {
  if (kind === 'none') return null;
  const t = canvasTex('eye-' + kind, (g, z) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, z, z);
    const dot = (x: number, y: number, r: number) => { const q = g.createRadialGradient(x, y, 0, x, y, r); q.addColorStop(0, '#fff'); q.addColorStop(0.55, '#fff'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
    if (kind === 'led') { g.fillStyle = '#1a1a1a'; g.fillRect(0, 0, z, z); dot(z / 2, z / 2, z * 0.42); } // round LEDs with a faint glow between
    if (kind === 'grid') { g.fillStyle = '#fff'; g.fillRect(z * 0.12, z * 0.12, z * 0.76, z * 0.76); } // square pixels, thin dark gaps
    if (kind === 'scan') { const q = g.createLinearGradient(0, 0, 0, z); q.addColorStop(0, '#222'); q.addColorStop(0.5, '#fff'); q.addColorStop(1, '#222'); g.fillStyle = q; g.fillRect(0, 0, z, z); } // soft horizontal scanlines
    if (kind === 'mask') { for (const [x, y] of [[0.5, 0.25], [0, 0.75], [1, 0.75]]) dot(x * z, y * z, z * 0.3); } // staggered dots, like a shadow mask
  }, 64);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace;
  return t;
}
/** give a lathe eye UVs in cells of its pattern: across by arc length round the dome, up by distance along its curve */
function eyeUV(geo: THREE.LatheGeometry, dist: number[], seg: number, arc: number, kind: string): void {
  const [px, py] = EYE_PITCH[kind] || [1, 1], uv = geo.attributes.uv, n = dist.length, pos = geo.attributes.position;
  for (let i = 0; i <= seg; i++) for (let j = 0; j < n; j++) {
    const k = i * n + j, r = Math.hypot(pos.getX(k), pos.getZ(k));
    uv.setXY(k, ((i / seg) - 0.5) * arc * r / px, dist[j] / py);
  }
  uv.needsUpdate = true;
}
/** the arms sit this far out to each side (just under the crate's edges, clear of the bot's skirt), and slide back
 * this far to stow along the bot's sides */
export const ARM_X = 0.43, ARM_STOW = 0.85;
export function botModel(): Bot {
  const b = LOOK.bot, root = new THREE.Group(), turn = new THREE.Group(), body = new THREE.Group(), head = new THREE.Group();
  root.add(turn); turn.add(body);
  const shellM = mat(b.shell, { rough: 0.4, metal: 0.05 });
  const darkM = mat(b.dark, { rough: 0.5, metal: 0.3 });
  const eyeM = glow(new THREE.MeshStandardMaterial({ color: b.eye, emissive: b.eye, emissiveIntensity: 1.8, toneMapped: false }));
  const glassM = mat(b.glass, { rough: 0.15, metal: 0.2 });
  // a see-through outline where walls or crates hide the bot (or its load): drawn only where something nearer covers it,
  // and not where that something is the bot or its load (they mark their pixels in the stencil buffer: see view.ts)
  const ghostM = new THREE.MeshBasicMaterial({ color: b.eye, transparent: true, opacity: 0, depthWrite: false, depthFunc: THREE.GreaterDepth, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8, // pulled forward, so the bot's own surface never counts as hiding it
    stencilWrite: true, stencilRef: BOT_STENCIL, stencilFunc: THREE.NotEqualStencilFunc,
    stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.KeepStencilOp });
  const ghostEyesM = ghostM.clone(); // same colour, drawn over the outline, so the eyes show at twice its strength
  // turn colours: lights (blink on a turn) and side panels, left then right
  // the darker turn colour glows harder, so both sides look equally bright at rest and when they pulse
  // (balanced on each colour's strongest channel, so neither washes out to white when it flashes)
  const peak = (c: string) => { const v = new THREE.Color(c); return Math.max(v.r, v.g, v.b); };
  const turnGain = [LOOK.left, LOOK.right].map((c, _i, all) => Math.sqrt(Math.min(...all.map(peak)) / peak(c)));
  const lit = (col: string, i: number, base: number, extra: object = {}) => { const m = glow(new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: base * turnGain[i], toneMapped: false, ...extra })); m.userData.base = base * turnGain[i]; m.userData.gain = turnGain[i]; return m; };
  const lights = [LOOK.left, LOOK.right].map((col, i) => lit(col, i, 0.3));
  const sideM = [LOOK.left, LOOK.right].map(col => { const m = glow(new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.45, toneMapped: false })); return m; });
  const bs = LOOK.botStyle, hull: THREE.Mesh[] = [], eyes = new THREE.Group();
  let setEyes = (_open: number, _right?: number): void => {};
  if (bs === 'now' || bs === 'a' || bs === 'd') {
    const skirt = mesh(new THREE.CylinderGeometry(0.34, 0.37, 0.09, 40), darkM); skirt.position.y = 0.06; body.add(skirt);
    const glowRing = mesh(new THREE.TorusGeometry(0.33, 0.018, 8, 48), eyeM, false, false); glowRing.rotation.x = Math.PI / 2; glowRing.position.y = 0.02; body.add(glowRing);
    const prof: THREE.Vector2[] = [[0, 0], [0.31, 0], [0.315, 0.02], [0.3, 0.44], [0.28, 0.5], [0.22, 0.545], [0.12, 0.565], [0, 0.57]].map(([r, y]) => new THREE.Vector2(r, y));
    const shell = mesh(new THREE.LatheGeometry(prof, 48), shellM); shell.position.y = 0.1; body.add(shell);
    hull.push(shell, skirt);
    // turn band: green on the left, purple on the right (style a: a deep band, lit, as bold as the prototype's)
    const bold = bs === 'a', bh = bold ? 0.15 : 0.045;
    const band = (lm: THREE.Material, start: number) => mesh(new THREE.CylinderGeometry(0.316, 0.316, bh, 32, 1, true, start, Math.PI), lm, false);
    const left = band(sideM[0], Math.PI), right = band(sideM[1], 0);
    left.position.y = right.position.y = bold ? 0.27 : 0.24; if (bs !== 'd') body.add(left, right);
    // head: visor, eyes, top lights and antenna (it shakes "no" on a refused put-down)
    body.add(head);
    if (bs === 'd') { // the eyes are the turn colours: green left, purple right, on a black glass face over the front of the dome
      const prof = (pts: number[][], k: number) => pts.map(([r, y]) => new THREE.Vector2(r * k, y + 0.1));
      const faceP = prof([[0.307, 0.3], [0.301, 0.44], [0.28, 0.5], [0.22, 0.545], [0.15, 0.562]], 1.013);
      const st = Math.PI / 24; // the shell's segment: patches start and end on its seams, so no facet of it pokes through
      head.add(mesh(new THREE.LatheGeometry(faceP, 52, Math.PI / 2 - st, Math.PI + 2 * st), glassM, false, false));
      const eyeP = prof([[0.305, 0.37], [0.301, 0.44], [0.28, 0.5], [0.235, 0.535]], 1.024);
      const eyeMs: [THREE.Mesh, number][] = [];
      for (const [i, a0] of [[0, Math.PI + 2 * st], [1, Math.PI - 10 * st]] as const) {
        const e = mesh(new THREE.LatheGeometry(eyeP, 32, a0, 8 * st), lights[i], false, false); head.add(e); eyeMs.push([e, a0]);
        const ge = new THREE.Mesh(e.geometry, ghostEyesM); ge.renderOrder = 6; e.add(ge); e.userData.ghostEye = ge; // over the outline
      }
      // blinking and narrowing: the eye keeps to the dome's curve, opening from a line across its middle
      const len = eyeP.slice(1).map((q, j) => q.distanceTo(eyeP[j])), total = len.reduce((a, b) => a + b);
      const cum = eyeP.map((_, j) => len.slice(0, j).reduce((a, b) => a + b, 0) - total / 2); // measured from the eye's middle
      const tex = eyeTex(LOOK.eyeTex);
      if (tex) {
        for (const [e] of eyeMs) eyeUV(e.geometry as THREE.LatheGeometry, cum, 32, 8 * st, LOOK.eyeTex);
        lights.forEach(m => { m.emissiveMap = tex; m.map = tex; m.needsUpdate = true; });
      }
      const at = (d: number) => { let j = 0; while (j < len.length - 1 && d > len[j]) d -= len[j++]; return eyeP[j].clone().lerp(eyeP[j + 1], Math.min(1, d / len[j])); };
      const cur = [1, 1];
      setEyes = (open: number, right = open) => [open, right].forEach((o, i) => {
        o = Math.max(0.06, Math.min(1, o));
        if (Math.abs(o - cur[i]) < 0.004) return;
        cur[i] = o;
        // sample the curve finely, and at its own corners, so the eye never dips under the black face (no seams)
        const d0 = total * (0.5 - o / 2), d1 = total * (0.5 + o / 2), ds = Array.from({ length: 13 }, (_, k) => d0 + (d1 - d0) * k / 12);
        let acc = 0; for (const l of len.slice(0, -1)) { acc += l; if (acc > d0 + 1e-4 && acc < d1 - 1e-4) ds.push(acc); }
        const pts = ds.sort((a, b) => a - b).map(at);
        const [e, a0] = eyeMs[i]; e.geometry.dispose(); e.geometry = e.userData.ghostEye.geometry = new THREE.LatheGeometry(pts, 32, a0, 8 * st);
        if (tex) eyeUV(e.geometry as THREE.LatheGeometry, ds.sort((a, b) => a - b).map(d => d - total / 2), 32, 8 * st, LOOK.eyeTex);
      });
      // lit from within: flat glow rather than shading, so no bands show across the curve
      // (a texture darkens part of the eye, so the lit part glows a little harder)
      lights.forEach(m => { m.color.multiplyScalar(0.15); m.roughness = 1; m.userData.base = m.emissiveIntensity = (tex ? 1.6 : 1.15) * m.userData.gain; });
    }
    const visor = mesh(new THREE.CylinderGeometry(0.297, 0.297, 0.15, 32, 1, true, Math.PI - 0.75, 1.5), glassM, false);
    visor.scale.set(1.035, 1, 1.035); visor.position.y = 0.43; if (bs !== 'd') head.add(visor);
    eyes.position.y = 0.43; head.add(eyes);
    if (bs !== 'd') for (const sx of [-1, 1]) {
      const e = mesh(new THREE.CapsuleGeometry(0.028, 0.05, 4, 10), eyeM, false, false);
      const a = Math.PI + sx * 0.28; e.rotation.z = Math.PI / 2; e.position.set(Math.sin(a) * 0.31, 0, Math.cos(a) * 0.31); e.rotation.y = a; eyes.add(e);
    }
    if (bs !== 'd') for (const [i, sx] of [[0, -1], [1, 1]] as const) {
      const l = mesh(new THREE.SphereGeometry(0.04, 16, 10), lights[i], false); l.position.set(sx * 0.13, 0.66, 0.06); head.add(l);
    }
    const ant = mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.12), darkM); ant.position.set(0, 0.72, 0.12); head.add(ant);
    const antTip = mesh(new THREE.SphereGeometry(0.028, 12, 8), eyeM, false); antTip.position.set(0, 0.79, 0.12); head.add(antTip);
    body.scale.set(1.1, 1.21, 1.1); // 1.15 blocks tall, as in the prototype
  }
  if (bs === 'b') { // rover: a boxy body on two tracks, each track striped in its turn colour, a head on a neck
    const trackM = mat('#23272f', { rough: 0.7, metal: 0.3 });
    for (const [i, sx] of [[0, -1], [1, 1]] as const) {
      const tr = mesh(rbox(0.12, 0.2, 0.74, 0.06), trackM); tr.position.set(sx * 0.32, 0.11, 0); body.add(tr); hull.push(tr);
      const st = mesh(rbox(0.014, 0.075, 0.58, 0.007), lights[i], false); st.position.set(sx * 0.381, 0.12, 0); body.add(st);
      const pan = mesh(rbox(0.012, 0.15, 0.4, 0.006), sideM[i], false); pan.position.set(sx * 0.272, 0.33, 0.02); body.add(pan);
      for (const z of [-0.25, 0, 0.25]) { const w = mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.02, 16), darkM, false); w.rotation.z = Math.PI / 2; w.position.set(sx * 0.385, 0.11, z); body.add(w); }
    }
    const hb = mesh(rbox(0.54, 0.3, 0.62, 0.07), shellM); hb.position.y = 0.33; body.add(hb); hull.push(hb);
    const ring = mesh(rbox(0.5, 0.025, 0.58, 0.012), eyeM, false); ring.position.y = 0.19; body.add(ring);
    body.add(head);
    const neck = mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.1, 16), darkM); neck.position.y = 0.52; head.add(neck);
    const hd = mesh(rbox(0.38, 0.22, 0.3, 0.06), shellM); hd.position.y = 0.67; head.add(hd); hull.push(hd);
    const vis = mesh(rbox(0.32, 0.12, 0.02, 0.02), glassM, false); vis.position.set(0, 0.68, -0.151); head.add(vis);
    eyes.position.set(0, 0.68, -0.163); head.add(eyes);
    for (const sx of [-1, 1]) { const e = mesh(new THREE.CapsuleGeometry(0.026, 0.05, 4, 10), eyeM, false, false); e.rotation.z = Math.PI / 2; e.position.x = sx * 0.07; eyes.add(e); }
    const ant = mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.1), darkM); ant.position.set(0.12, 0.83, 0.06); head.add(ant);
    const tip = mesh(new THREE.SphereGeometry(0.024, 12, 8), eyeM, false); tip.position.set(0.12, 0.89, 0.06); head.add(tip);
  }
  if (bs === 'c') { // hover drone: a saucer with a glass dome, its rim lit green on the left and purple on the right
    const hov = new THREE.Group(); hov.position.y = 0.08; hov.scale.setScalar(1.2); body.add(hov);
    const prof = [[0, 0.1], [0.2, 0.08], [0.38, 0.16], [0.41, 0.21], [0.38, 0.27], [0.25, 0.32], [0, 0.33]].map(([r, y]) => new THREE.Vector2(r, y));
    const saucer = mesh(new THREE.LatheGeometry(prof, 48), shellM); hov.add(saucer); hull.push(saucer);
    const under = mesh(new THREE.CircleGeometry(0.16, 32), eyeM, false); under.rotation.x = Math.PI / 2; under.position.y = 0.095; hov.add(under);
    for (const [i, a0] of [[0, Math.PI], [1, 0]] as const) { // rim halves: theta 0 points along +z (the back), so pi..2pi is the left (-x)
      const rim = mesh(new THREE.CylinderGeometry(0.415, 0.415, 0.06, 40, 1, true, a0 + 0.08, Math.PI - 0.16), lights[i], false); rim.position.y = 0.21; hov.add(rim);
      const fin = mesh(rbox(0.05, 0.16, 0.26, 0.02), sideM[i]); fin.position.set((i ? 1 : -1) * 0.33, 0.36, 0.1); fin.rotation.z = (i ? -1 : 1) * 0.35; hov.add(fin);
    }
    hov.add(head);
    const domeM = new THREE.MeshStandardMaterial({ color: b.glass, roughness: 0.1, metalness: 0.3, transparent: true, opacity: 0.85 });
    const dome = mesh(new THREE.SphereGeometry(0.22, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), domeM, false); dome.position.y = 0.32; head.add(dome); hull.push(dome);
    const core = mesh(new THREE.SphereGeometry(0.1, 16, 12), shellM); core.position.y = 0.36; head.add(core);
    eyes.position.set(0, 0.4, -0.085); head.add(eyes);
    for (const sx of [-1, 1]) { const e = mesh(new THREE.CapsuleGeometry(0.018, 0.03, 4, 8), eyeM, false, false); e.rotation.z = Math.PI / 2; e.position.x = sx * 0.04; eyes.add(e); }
    const ant = mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.12), darkM); ant.position.set(0, 0.58, 0); head.add(ant);
    const tip = mesh(new THREE.SphereGeometry(0.026, 12, 8), eyeM, false); tip.position.set(0, 0.65, 0); head.add(tip);
  }
  for (const part of hull) { const gh = new THREE.Mesh(part.geometry, ghostM); gh.renderOrder = 5; part.add(gh); }
  // carriage with two retractable arms (as in the prototype): stowed, they lie back along the bot's sides; to carry they
  // slide out in front, one under each side of the crate. arms.position.z: 0 out, ARM_STOW stowed (see view.ts)
  const railM = mat(b.dark, { rough: 0.4, metal: 0.6 });
  const carriage = new THREE.Group(); turn.add(carriage);
  const arms = new THREE.Group(); carriage.add(arms);
  const style = LOOK.arms;
  if (style === 'mast') { // forklift: a mast of two rails at the front, a back plate, forks
    for (const sx of [-1, 1]) { const r = mesh(rbox(0.05, 1.05, 0.05, 0.02), railM); r.position.set(sx * 0.2, 0.53, -0.37); turn.add(r); }
    const cap = mesh(rbox(0.46, 0.05, 0.06, 0.02), railM); cap.position.set(0, 1.06, -0.37); turn.add(cap);
    const back = mesh(rbox(0.96, 0.1, 0.05, 0.02), railM); back.position.set(0, 0.07, -0.41); carriage.add(back);
    const strip = mesh(new THREE.BoxGeometry(0.42, 0.025, 0.01), eyeM, false); strip.position.set(0, 0.08, -0.437); carriage.add(strip);
  }
  // a: a sleeve on each side that the arm telescopes out of, riding up and down a glowing track on the bot's flank
  // b: the same sleeves hung from a collar that rings the bot and slides up and down its body
  // c: no sleeves: a small glowing pod on each side, and the arms are blades of light
  if (style === 'a' || style === 'b') {
    for (const sx of [-1, 1]) {
      const sl = mesh(rbox(0.085, 0.06, 0.86, 0.02), railM); sl.position.set(sx * ARM_X, 0.03, -0.02); carriage.add(sl);
      const ln = mesh(new THREE.BoxGeometry(0.006, 0.018, 0.7), eyeM, false); ln.position.set(sx * (ARM_X + 0.043), 0.03, -0.02); carriage.add(ln);
    }
  }
  if (style === 'a') for (const sx of [-1, 1]) {
    const tr = mesh(rbox(0.05, 0.86, 0.1, 0.02), railM); tr.position.set(sx * 0.375, 0.5, -0.02); turn.add(tr);
    const gl = mesh(new THREE.BoxGeometry(0.008, 0.74, 0.02), eyeM, false); gl.position.set(sx * 0.401, 0.5, -0.02); turn.add(gl);
  }
  if (style === 'b') {
    const ring = mesh(new THREE.TorusGeometry(0.43, 0.035, 10, 48), railM); ring.rotation.x = Math.PI / 2; ring.position.y = 0.03; carriage.add(ring);
    const rl = mesh(new THREE.TorusGeometry(0.43, 0.008, 6, 64), eyeM, false); rl.rotation.x = Math.PI / 2; rl.position.y = 0.068; carriage.add(rl);
  }
  // light blades and their pods take the turn colours: green on the left, purple on the right; stowed, a pod's back
  // lights up like its front (armBacks, scaled by view.ts)
  const armCol = [LOOK.left, LOOK.right], armBacks: THREE.Mesh[] = [];
  const podLight = armCol.map((col, i) => lit(col, i, 1.4));
  const pods = new THREE.Group(); carriage.add(pods); // rides a little higher while the arms are stowed (view.ts)
  // each side's pod is a group of its own (podSides, left then right), so one can be raised as a fist (view.ts, after a
  // win); its origin is the pod's middle, front along -z
  const podSides: THREE.Group[] = [];
  if (style === 'c') for (const [i, sx] of [[0, -1], [1, 1]] as const) {
    const side = new THREE.Group(); side.position.set(sx * ARM_X, 0.04, -0.05); side.rotation.order = 'ZYX'; pods.add(side); podSides.push(side); // tilt (x) first, then yaw, then lean (z)
    const pod = mesh(new THREE.CapsuleGeometry(0.05, 0.16, 6, 14), railM); pod.rotation.x = Math.PI / 2; side.add(pod);
    const ey = mesh(new THREE.SphereGeometry(0.03, 12, 8), podLight[i], false); ey.position.set(0, 0, -0.14); side.add(ey);
    const bk = mesh(new THREE.SphereGeometry(0.03, 12, 8), podLight[i], false); bk.position.set(0, 0, 0.14); side.add(bk); armBacks.push(bk);
  }
  const bladeMs = armCol.map((col, i) => style === 'c' ? lit(col, i, 1.1, { transparent: true, opacity: 0.85 }) : railM);
  // the pods and blades pulse with the eye on that side when the bot turns
  if (style === 'c') lights.forEach((lm, i) => { lm.userData.links = [podLight[i], bladeMs[i]]; });
  for (const [i, sx] of [[0, -1], [1, 1]] as const) {
    const f = mesh(style === 'c' ? rbox(0.05, 0.032, 0.84, 0.014) : rbox(0.06, 0.035, 0.86, 0.014), bladeMs[i], style !== 'c'); f.position.set(sx * ARM_X, style === 'mast' ? 0.018 : 0.03, -0.86); arms.add(f);
    if (style !== 'c') { const tip = mesh(new THREE.BoxGeometry(0.06, 0.036, 0.04), eyeM, false); tip.position.set(sx * ARM_X, style === 'mast' ? 0.018 : 0.03, -1.27); arms.add(tip); }
  }
  const load = new THREE.Group(); load.position.set(0, 0.03, -1); carriage.add(load);
  return { setEyes: (o: number, r?: number) => setEyes(o, r), root, turn, body, head, carriage, arms, pods, podSides, armBacks, load, eyes, lights, eyeM, ghost: ghostM, ghostEyes: ghostEyesM };
}

/* ---------- level complete: each crate on its pad opens its two flaps and sends up a beam of light ---------- */
export interface Burst { root: THREE.Group; update(t: number): void; dispose(): void }
const BEAM_H = 5;
/** t in seconds since this crate's turn began */
export function crateBurst(c: Crate): Burst {
  const root = new THREE.Group(), s = 0.9, top = HU / 2 + HU * s / 2, col = new THREE.Color(LOOK.cratesOn[c.k || 0][1]);
  // the opened crate is hollow: four walls and a floor (it replaces the solid box, see view.ts), plain outside and
  // lit inside by the beam, brightest at the bottom where the light comes from
  const k = c.k || 0, T = 0.035, H = HU * s, base = top - H, ink = LOOK.crates[k][1];
  const outM = mat('#ffffff', { map: faceTex(ink) });
  const lit = canvasTex('litWall', (g, z) => { const v = g.createLinearGradient(0, z, 0, 0); v.addColorStop(0, '#fff'); v.addColorStop(1, '#555'); g.fillStyle = v; g.fillRect(0, 0, z, z); }, 64);
  const inM = mat(shade(ink, -0.3), { emissive: col, emap: lit, ei: 0, rough: 0.8 });
  const shell = new THREE.Group(); root.add(shell);
  for (const [w, d, x, z] of [[T, s, (s - T) / 2, 0], [T, s, -(s - T) / 2, 0], [s, T, 0, (s - T) / 2], [s, T, 0, -(s - T) / 2]] as const) {
    const wall = mesh(rbox(w, H, d, 0.012), outM); wall.position.set(x, base + H / 2, z); shell.add(wall);
  }
  const floor = mesh(new THREE.BoxGeometry(s - 2 * T, T, s - 2 * T), outM); floor.position.y = base + T / 2; shell.add(floor);
  // the lining, facing inwards
  const inner = s - 2 * T - 0.002, lh = H - T;
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2, pl = new THREE.Mesh(new THREE.PlaneGeometry(inner, lh), inM);
    pl.position.set(Math.sin(a) * -inner / 2, base + T + lh / 2, Math.cos(a) * -inner / 2); pl.rotation.y = a; shell.add(pl);
  }
  const fl = new THREE.Mesh(new THREE.PlaneGeometry(inner, inner), inM); fl.rotation.x = -Math.PI / 2; fl.position.y = base + T + 0.001; shell.add(fl);
  // the flaps: plain crate colour, lit by the beam as they open
  const flapM = mat('#ffffff', { map: faceTex(LOOK.crates[c.k || 0][1]), emissive: col, ei: 0 });
  const pivots: THREE.Group[] = [];
  for (const sx of [-1, 1]) { // hinged on opposite edges, they swing up and out
    const pv = new THREE.Group(); pv.position.set(sx * s / 2, top + 0.012, 0);
    const f = mesh(rbox(s / 2, 0.022, s, 0.01), flapM, false); f.position.x = -sx * s / 4; pv.add(f);
    root.add(pv); pivots.push(pv);
  }
  // the beam: a cone opening upwards, drawn additively; brightest through its middle, fading softly to its edges
  // (by how square-on each part faces the camera) and towards the top
  const beamM = glow(new THREE.ShaderMaterial({
    uniforms: { col: { value: col.clone() }, op: { value: 0 } },
    vertexShader: `varying vec3 vN; varying vec3 vV; varying float vH;
      void main() { vH = position.y / ${BEAM_H.toFixed(1)}; vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 col; uniform float op; varying vec3 vN; varying vec3 vV; varying float vH;
      void main() {
        // every pow() base clamped to 0..1: at the beam's top edge vH can come out a hair over 1, and pow() of a negative
        // number is NaN, which some drivers (Firefox) write to the half-float targets as flickering black (Paul 2026-12-22)
        vec3 n = vN * inversesqrt(max(dot(vN, vN), 1e-8)); float c = clamp(abs(dot(n, vV)), 0.0, 1.0), h = clamp(vH, 0.0, 1.0);
        float edge = pow(c, 2.2), fall = pow(1.0 - h, 1.6) * smoothstep(0.0, 0.06, h);
        vec3 tint = col * (0.55 + 0.75 * pow(c, 4.0)); gl_FragColor = vec4(max(tint * edge * fall * op, 0.0), 1.0); }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
  }));
  const beamGeo = new THREE.CylinderGeometry(0.85, 0.36, BEAM_H, 48, 1, true); beamGeo.translate(0, BEAM_H / 2, 0);
  const beam = new THREE.Mesh(beamGeo, beamM); beam.position.y = base + T; beam.scale.y = 0.001; beam.renderOrder = 6; root.add(beam);
  // particles spiralling up inside the beam
  const N = 70, pos = new Float32Array(N * 3), seed = Array.from({ length: N }, () => [Math.random() * Math.PI * 2, 0.08 + Math.random() * 0.26, 0.6 + Math.random() * 0.9, Math.random()]);
  const pgeo = new THREE.BufferGeometry(); pgeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const dot = canvasTex('fuzzdot', (g, z) => { const r = g.createRadialGradient(z / 2, z / 2, 0, z / 2, z / 2, z / 2); r.addColorStop(0, '#fffc'); r.addColorStop(0.15, '#fff8'); r.addColorStop(0.45, '#fff2'); r.addColorStop(1, '#fff0'); g.fillStyle = r; g.fillRect(0, 0, z, z); }, 32);
  const pm = glow(new THREE.PointsMaterial({ color: col.clone().lerp(new THREE.Color('#ffffff'), 0.15), map: dot, size: 3.2 * Math.min(devicePixelRatio, 2), sizeAttenuation: false, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  const pts = new THREE.Points(pgeo, pm); pts.position.y = base + T; pts.frustumCulled = false; pts.renderOrder = 7; root.add(pts);
  // a little figure that drifts up out of the crate on the beam, paddling its arms and legs, turning now and then and
  // sometimes somersaulting
  // no depth write: a figure fading out in front of a neighbouring beam would otherwise cut a hard black hole in it
  const figM = new THREE.MeshBasicMaterial({ color: '#0b0e15', transparent: true, opacity: 1, depthWrite: false });
  // fig (drifts) > tilt (lying back to upright) > pose (somersaults); the body is about 0.85 tall before scaling
  const fig = new THREE.Group(), tilt = new THREE.Group(), pose = new THREE.Group(); fig.add(tilt); tilt.add(pose); fig.scale.setScalar(0.62); root.add(fig);
  const part = (g: THREE.BufferGeometry, x: number, y: number, z: number, sc?: [number, number, number]) => { const m = new THREE.Mesh(g, figM); m.position.set(x, y, z); if (sc) m.scale.set(...sc); return m; };
  /** a tapered limb segment hanging down from its joint, with a round joint at the top */
  const seg = (r1: number, r2: number, len: number) => { const g = new THREE.Group(); g.add(part(new THREE.CylinderGeometry(r1, r2, len, 10), 0, -len / 2, 0), part(new THREE.SphereGeometry(r1, 10, 8), 0, 0, 0)); return g; };
  pose.add(part(new THREE.CapsuleGeometry(0.1, 0.2, 4, 12), 0, 0.07, 0, [1.3, 1, 0.75])); // chest
  pose.add(part(new THREE.SphereGeometry(0.1, 12, 10), 0, -0.1, 0, [1.25, 0.85, 0.85])); // hips
  pose.add(part(new THREE.CylinderGeometry(0.035, 0.04, 0.08, 8), 0, 0.29, 0)); // neck
  pose.add(part(new THREE.SphereGeometry(0.088, 16, 12), 0, 0.38, 0.005, [0.92, 1.05, 1])); // head
  const arms: { up: THREE.Group; low: THREE.Group }[] = [], legs: { up: THREE.Group; low: THREE.Group }[] = [];
  for (const sx of [-1, 1]) {
    const up = seg(0.042, 0.034, 0.16); up.position.set(sx * 0.15, 0.22, 0); pose.add(up);
    const low = seg(0.033, 0.027, 0.15); low.position.y = -0.165; up.add(low);
    low.add(part(new THREE.SphereGeometry(0.034, 10, 8), 0, -0.165, 0, [0.8, 1.2, 0.6])); // hand
    arms.push({ up, low });
    const th = seg(0.058, 0.044, 0.2); th.position.set(sx * 0.07, -0.13, 0); pose.add(th);
    const sh = seg(0.043, 0.032, 0.2); sh.position.y = -0.205; th.add(sh);
    sh.add(part(new THREE.BoxGeometry(0.06, 0.035, 0.11), 0, -0.21, 0.03)); // foot
    legs.push({ up: th, low: sh });
  }
  const delay = Math.random() * 1.2; // each one leaves at its own moment
  const seedF = Math.random() * 100, hash = (n: number) => { const x = Math.sin(n * 12.9898 + seedF) * 43758.5453; return x - Math.floor(x); };
  fig.visible = false;
  root.traverse(o => { o.raycast = () => {}; }); // never counts as hiding the bot
  const sm = (a: number, b: number, t: number) => { const x = Math.min(1, Math.max(0, (t - a) / (b - a))); return x * x * (3 - 2 * x); };
  return {
    root,
    update(t: number) {
      const ot = Math.min(1, t / 0.22), open = 1 - (1 - ot) ** 3, back = Math.sin(Math.min(1, t / 0.45) * Math.PI) * 0.22; // they burst open fast and bounce back a little
      pivots.forEach((pv, i) => { pv.rotation.z = (i ? -1 : 1) * (open * 2.1 + back); });
      flapM.emissiveIntensity = 0.75 * open; inM.emissiveIntensity = 1.4 * open;
      const grow = sm(0.08, 0.5, t), flick = 0.9 + 0.1 * Math.sin(t * 13) * Math.sin(t * 7.3);
      beam.scale.y = Math.max(0.001, grow);
      beamM.uniforms.op.value = 0.75 * grow * flick;
      beam.rotation.y = t * 0.6;
      pm.opacity = sm(0.2, 0.7, t);
      for (let i = 0; i < N; i++) {
        const [a0, r, sp, ph] = seed[i], h = ((t * sp * 0.9 + ph * BEAM_H) % BEAM_H) * grow, a = a0 + t * 2.4 + h * 1.3, rr = r * (1 + 1.3 * h / BEAM_H); // spreading with the cone
        pos[i * 3] = Math.cos(a) * rr; pos[i * 3 + 1] = h; pos[i * 3 + 2] = Math.sin(a) * rr;
      }
      pgeo.attributes.position.needsUpdate = true;
      // the figure lies on its back in the crate, then floats up, slowly coming upright
      const tf = t - 0.6 - delay, lift = Math.max(0, tf - 0.5), rise = 0.5 * lift * sm(0, 1.2, lift);
      fig.visible = LOOK.figures && tf > 0 && rise < 4.4;
      if (fig.visible) {
        const up = sm(0.7, 2.8, tf), stir = sm(0.2, 1.2, tf); // stir: limbs start moving gently once it wakes
        fig.position.set(Math.sin(tf * 0.7 + seedF) * 0.08 * up, base + T + 0.08 + rise, Math.cos(tf * 0.55 + seedF) * 0.08 * up);
        tilt.rotation.x = -Math.PI / 2 * (1 - up);
        figM.opacity = 1 - sm(3.4, 4.4, rise);
        // unhurried paddling: arms sweep out and back with soft elbows, legs kick slowly in turn with bending knees
        arms.forEach(({ up: u, low }, i) => {
          const sx = i ? 1 : -1, w = Math.sin(tf * 2 + i * 0.7);
          u.rotation.z = sx * (0.25 + stir * (0.75 + 0.45 * w)); u.rotation.x = -0.2 * stir * Math.sin(tf * 1.3 + i);
          low.rotation.x = -(0.35 + stir * 0.45 * (0.5 + 0.5 * Math.sin(tf * 2 + i * 0.7 + 1)));
        });
        legs.forEach(({ up: u, low }, i) => {
          const k = Math.sin(tf * 1.7 + i * Math.PI);
          u.rotation.x = -0.15 - stir * 0.35 * k; u.rotation.z = (i ? 1 : -1) * (0.06 + stir * 0.08 * (1 + Math.sin(tf * 1.1)));
          low.rotation.x = 0.25 + stir * 0.45 * (0.5 + 0.5 * Math.sin(tf * 1.7 + i * Math.PI + 1.2));
        });
        // once upright: now and then a slow turn, and in some stretches a somersault
        fig.rotation.y = seedF + up * (tf * 0.35 + 1.2 * sm(0, 1, Math.sin(tf * 0.45) * 0.5 + 0.5));
        const win = 3.2, k = Math.floor(tf / win), ph = (tf - k * win) / 1.3;
        pose.rotation.x = k > 0 && hash(k) > 0.45 && ph < 1 ? Math.PI * 2 * sm(0, 1, ph) : 0;
        pose.rotation.z = 0.15 * up * Math.sin(tf * 0.9);
      }
    },
    dispose() { root.removeFromParent(); for (const g of [beamGeo, pgeo]) g.dispose(); for (const m of [beamM, pm, flapM, outM, inM, figM]) m.dispose(); fig.traverse(o => { if (o instanceof THREE.Mesh) o.geometry.dispose(); }); },
  };
}
