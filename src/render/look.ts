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
  centreGlow: false,
  /** how hard darker colours glow to keep up with gold (by luminance ratio to this power): 2 so blue and pink reach the bloom too */
  glowEven: 2,
  pad: ['#ffcc55', '#5b9bff', '#ff5cdc', '#3cf5dc'],
  bot: { shell: '#c9ced6', dark: '#2b3038', eye: '#16c9bd', glass: '#1a2026' },
  left: '#22b357', right: '#9a5cf5', // turn colours
  flash: '#e5484d',
  round: 0.05,
  light: { hemi: 0.75, sun: 1.9, env: 0.5, exp: 1 },
  bloom: { strength: 0.45, radius: 0.45, threshold: 1.0 },
  line: 'rgba(0,0,0,.16)', lineW: 5,
};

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
function faceTex(base: string, sym?: string | null): THREE.CanvasTexture {
  return canvasTex(['face', base, sym].join(), (g, s) => {
    g.fillStyle = base; g.fillRect(0, 0, s, s);
    g.strokeStyle = LOOK.line; g.lineWidth = LOOK.lineW; g.strokeRect(s * .18, s * .18, s * .64, s * .64);
    if (sym) { symbolPath(g, s, sym); g.fillStyle = '#2a1606'; g.fill(); }
  });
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
export const PALETTES: Record<string, { name: string; off: [string, string][]; on: [string, string][]; glow: number; centre?: boolean }> = {
  now: { name: 'Now', off: BASE, on: [GOLD, ...BASE.slice(1)], glow: 0.22 },
  a: { name: 'A: darker, glows today\'s colours', off: BASE.map((p, k) => k ? p.map(c => shade(c, -0.3)) as [string, string] : p), on: [GOLD, ...BASE.slice(1)], glow: 0.35 },
  b: { name: 'B: darker, glows pastel', off: BASE.map((p, k) => k ? p.map(c => shade(c, -0.3)) as [string, string] : p), on: [GOLD, ...BASE.slice(1).map(p => p.map(c => shade(c, 0.35)) as [string, string])], glow: 0.3 },
  c: { name: 'C: deep, glows bright', off: BASE.map((p, k) => k ? p.map(c => shade(c, -0.45)) as [string, string] : p), on: [GOLD, ...BASE.slice(1).map(p => p.map(c => shade(c, 0.15)) as [string, string])], glow: 0.5 },
  e: { name: 'D with a light in the middle', off: BASE.map((p, k) => k ? p.map(c => shade(c, -0.45)) as [string, string] : p), on: [GOLD, ...BASE.slice(1)], glow: 0.3, centre: true },
  d: { name: 'D: like C, glow keeps colour', off: BASE.map((p, k) => k ? p.map(c => shade(c, -0.45)) as [string, string] : p), on: [GOLD, ...BASE.slice(1)], glow: 0.3 },
};
let paletteVersion = 0;
/** a face's glow: full in the middle, fading to a quarter at the edges */
const centreTex = () => canvasTex('centreGlow', (g, s) => {
  const r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s * 0.62);
  r.addColorStop(0, '#ffffff'); r.addColorStop(0.35, '#d8d8d8'); r.addColorStop(1, '#404040');
  g.fillStyle = r; g.fillRect(0, 0, s, s);
});
export function usePalette(key: string): void {
  const p = PALETTES[key] || PALETTES.now;
  LOOK.crates = p.off; LOOK.cratesOn = p.on; LOOK.onGlow = p.glow; LOOK.centreGlow = !!p.centre; paletteVersion++;
}

export function crateMats(c: Pick<Crate, 'k' | 's'>, on: boolean): THREE.Material[] {
  return M(['crate', c.k, c.s, on, paletteVersion].join(), () => {
    const k = c.k || 0;
    if (!on) {
      const [light, mid] = LOOK.crates[k];
      const side = mat('#ffffff', { map: faceTex(mid) }), top = mat('#ffffff', { map: faceTex(light, c.s) });
      return [side, side, top, side, side, side];
    }
    // on its pad a crate lights up: orange turns gold, the others glow brighter in their own colour
    // darker colours glow harder, so every crate on its pad looks as bright as a gold one (bloom only catches the bright)
    const [light, mid] = LOOK.cratesOn[k], glow = mid;
    const lum = (c: string) => { const v = new THREE.Color(c); return 0.2126 * v.r + 0.7152 * v.g + 0.0722 * v.b; };
    const ei = LOOK.onGlow * Math.min(8, Math.max(1, lum(LOOK.cratesOn[0][1]) / lum(mid)) ** LOOK.glowEven);
    // with centreGlow each face glows brightest in the middle, fading to its edges, as if lit from inside
    const emap = LOOK.centreGlow ? centreTex() : null, e2 = LOOK.centreGlow ? ei * 1.6 : ei;
    const side = mat('#ffffff', { map: faceTex(mid), emissive: glow, ei: e2, emap }), top = mat('#ffffff', { map: faceTex(light, c.s), emissive: glow, ei: e2, emap });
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
    g.add(prism(prof, 0.9, M('rampcrate' + c.k, () => mat(col[1], { rough: 0.6 }))));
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

/** a column of n wall blocks */
export function wallModel(n: number): THREE.Mesh {
  const top = M('wallTop', () => mat('#ffffff', {
    map: canvasTex('wallT', (g, z) => { g.fillStyle = LOOK.wallTop; g.fillRect(0, 0, z, z); }),
    emap: canvasTex('wallTE', (g, z) => { g.fillStyle = '#000'; g.fillRect(0, 0, z, z); g.strokeStyle = '#0f6e78'; g.lineWidth = 8; g.strokeRect(4, 4, z - 8, z - 8); }),
    emissive: '#ffffff', ei: 0.7, metal: 0.6, rough: 0.4,
  }));
  const side = M('wallSide', () => mat('#ffffff', {
    map: canvasTex('wall', (g, z) => { g.fillStyle = LOOK.wall; g.fillRect(0, 0, z, z); g.strokeStyle = '#1a1f2a'; g.lineWidth = 4; g.strokeRect(14, 14, z - 28, z - 28); }),
    emap: canvasTex('wallE', (g, z) => { g.fillStyle = '#000'; g.fillRect(0, 0, z, z); g.fillStyle = '#0f6e78'; g.fillRect(0, 0, z, 5); }),
    emissive: '#ffffff', ei: 0.7, metal: 0.6, rough: 0.4,
  }));
  const m = mesh(rbox(1, n * HU, 1, LOOK.round * 0.6), [side, side, top, side, side, side]);
  m.position.y = n * HU / 2;
  return m;
}

/** half of a fixed ramp (part 0 lower, 1 upper), one cell, rising north: a whole ramp is two cells long and one
 * block high */
export function rampHalfModel(part: 0 | 1): THREE.Group {
  const g = new THREE.Group(), h0 = part * HU / 2;
  const prof: [number, number][] = part ? [[-.5, 0], [.5, 0], [.5, HU], [-.5, HU / 2]] : [[-.5, 0], [.5, 0], [.5, HU / 2]];
  g.add(prism(prof.map(([a, u]) => [a * 0.999, u]), 0.98, M('ramp', () => mat(LOOK.ramp, { rough: 0.7, metal: 0.5 }))));
  const ang = Math.atan2(HU, 2), sm = M('stripe', () => mat(LOOK.stripe, { emissive: LOOK.stripe, ei: 1.2 }));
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
    if (p.s) { symbolPath(g, s, p.s); g.lineWidth = s * .05; g.lineJoin = 'round'; g.stroke(); g.globalAlpha = .18; g.fill(); g.globalAlpha = 1; }
    g.beginPath(); g.lineWidth = s * (p.s ? .035 : .07); g.arc(s / 2, s / 2, s * (p.s ? .44 : .33), 0, 7); g.stroke();
  });
  const material = new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, toneMapped: false, color: new THREE.Color(1.35, 1.35, 1.35) });
  const pm = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.92), material);
  pm.rotation.x = -Math.PI / 2; pm.rotation.z = -(p.r || 0) * Math.PI / 2;
  pm.renderOrder = 2;
  return pm;
}

/** the lifter bot, facing north. turn: everything that turns; body: the capsule (bobs); carriage: forks (rise) */
export interface Bot {
  root: THREE.Group; turn: THREE.Group; body: THREE.Group; head: THREE.Group; carriage: THREE.Group; load: THREE.Group;
  eyes: THREE.Group; lights: THREE.MeshStandardMaterial[]; eyeM: THREE.MeshStandardMaterial;
  /** the see-through outline, shown while something hides the bot */
  ghost: THREE.MeshBasicMaterial;
}
export function botModel(): Bot {
  const b = LOOK.bot, root = new THREE.Group(), turn = new THREE.Group(), body = new THREE.Group(), head = new THREE.Group();
  root.add(turn); turn.add(body);
  const shellM = mat(b.shell, { rough: 0.4, metal: 0.05 });
  const darkM = mat(b.dark, { rough: 0.5, metal: 0.3 });
  const eyeM = new THREE.MeshStandardMaterial({ color: b.eye, emissive: b.eye, emissiveIntensity: 1.8, toneMapped: false });
  const glassM = mat(b.glass, { rough: 0.15, metal: 0.2 });
  const skirt = mesh(new THREE.CylinderGeometry(0.34, 0.37, 0.09, 40), darkM); skirt.position.y = 0.06; body.add(skirt);
  const glowRing = mesh(new THREE.TorusGeometry(0.33, 0.018, 8, 48), eyeM, false, false); glowRing.rotation.x = Math.PI / 2; glowRing.position.y = 0.02; body.add(glowRing);
  const prof: THREE.Vector2[] = [[0, 0], [0.31, 0], [0.315, 0.02], [0.3, 0.44], [0.28, 0.5], [0.22, 0.545], [0.12, 0.565], [0, 0.57]].map(([r, y]) => new THREE.Vector2(r, y));
  const shell = mesh(new THREE.LatheGeometry(prof, 48), shellM); shell.position.y = 0.1; body.add(shell);
  // a see-through outline where walls or crates hide the bot (or its load): drawn only where something nearer covers it,
  // and not where that something is the bot or its load (they mark their pixels in the stencil buffer: see view.ts)
  const ghostM = new THREE.MeshBasicMaterial({ color: b.eye, transparent: true, opacity: 0, depthWrite: false, depthFunc: THREE.GreaterDepth, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8, // pulled forward, so the bot's own surface never counts as hiding it
    stencilWrite: true, stencilRef: BOT_STENCIL, stencilFunc: THREE.NotEqualStencilFunc,
    stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.KeepStencilOp });
  for (const part of [shell, skirt]) { const gh = new THREE.Mesh(part.geometry, ghostM); gh.renderOrder = 5; part.add(gh); }
  // turn band: green on the left, purple on the right
  const band = (col: string, start: number) => mesh(new THREE.CylinderGeometry(0.306, 0.306, 0.045, 32, 1, true, start, Math.PI), mat(col, { emissive: col, ei: 0.25 }), false);
  const left = band(LOOK.left, Math.PI), right = band(LOOK.right, 0);
  left.position.y = right.position.y = 0.24; body.add(left, right);
  // head: visor, eyes, top lights and antenna (it shakes "no" on a refused put-down)
  body.add(head);
  const visor = mesh(new THREE.CylinderGeometry(0.297, 0.297, 0.15, 32, 1, true, Math.PI - 0.75, 1.5), glassM, false);
  visor.scale.set(1.035, 1, 1.035); visor.position.y = 0.43; head.add(visor);
  const eyes = new THREE.Group(); eyes.position.y = 0.43; head.add(eyes);
  for (const sx of [-1, 1]) {
    const e = mesh(new THREE.CapsuleGeometry(0.028, 0.05, 4, 10), eyeM, false, false);
    const a = Math.PI + sx * 0.28; e.rotation.z = Math.PI / 2; e.position.set(Math.sin(a) * 0.31, 0, Math.cos(a) * 0.31); e.rotation.y = a; eyes.add(e);
  }
  const lights: THREE.MeshStandardMaterial[] = [];
  for (const [sx, col] of [[-1, LOOK.left], [1, LOOK.right]] as const) {
    const lm = new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.3, toneMapped: false });
    const l = mesh(new THREE.SphereGeometry(0.04, 16, 10), lm, false); l.position.set(sx * 0.13, 0.66, 0.06); head.add(l); lights.push(lm);
  }
  const ant = mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.12), darkM); ant.position.set(0, 0.72, 0.12); head.add(ant);
  const antTip = mesh(new THREE.SphereGeometry(0.028, 12, 8), eyeM, false); antTip.position.set(0, 0.79, 0.12); head.add(antTip);
  // mast: two rails at the front
  const railM = mat(b.dark, { rough: 0.4, metal: 0.6 });
  for (const sx of [-1, 1]) { const r = mesh(rbox(0.05, 1.05, 0.05, 0.02), railM); r.position.set(sx * 0.2, 0.53, -0.37); turn.add(r); }
  const cap = mesh(rbox(0.46, 0.05, 0.06, 0.02), railM); cap.position.set(0, 1.06, -0.37); turn.add(cap);
  // carriage with forks; a carried crate sits on it one cell in front
  const carriage = new THREE.Group(); turn.add(carriage);
  const back = mesh(rbox(0.5, 0.14, 0.04, 0.015), railM); back.position.set(0, 0.08, -0.41); carriage.add(back);
  const strip = mesh(new THREE.BoxGeometry(0.42, 0.025, 0.01), eyeM, false); strip.position.set(0, 0.1, -0.432); carriage.add(strip);
  for (const sx of [-1, 1]) {
    const f = mesh(rbox(0.08, 0.03, 0.86, 0.012), railM); f.position.set(sx * 0.2, 0.015, -0.86); carriage.add(f);
    const tip = mesh(new THREE.BoxGeometry(0.08, 0.031, 0.05), eyeM, false); tip.position.set(sx * 0.2, 0.015, -1.27); carriage.add(tip);
  }
  const load = new THREE.Group(); load.position.set(0, 0.03, -1); carriage.add(load);
  body.scale.setScalar(1.1);
  return { root, turn, body, head, carriage, load, eyes, lights, eyeM, ghost: ghostM };
}
