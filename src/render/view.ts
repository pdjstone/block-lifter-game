// The 3D view of a Game: builds the board, places the bot and crates from the game state, and animates each action.
// It never changes the game; the caller runs game.do(a) and hands the result here.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { DX, DY, isCrate, type Action, type Crate, type Game, type Pad, type Refusal, type Result } from '../core/rules.ts';
import { ARM_X, HU, BOT_STENCIL, LOOK, canvasTex, type Glow, crateModel, crateMats, floorTile, ARM_STOW, wallModel, rampHalfModel, padModel, botModel, crateBurst, type Burst, type Bot } from './look.ts';

const EL = Math.PI / 6; // 30° camera elevation: 2:1 isometric
const ease = (t: number) => (t < .5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
export type Ease = 'inout' | 'in' | 'lin' | 'out' | 'raw';
const EASE: Record<Ease, (t: number) => number> = { inout: ease, in: t => t * t, raw: (t: number) => t, lin: t => t, out: t => 1 - (1 - t) ** 2 };
const rad = (d: number) => d * Math.PI / 180;
export type Quality = 'high' | 'low';

interface Tween { t0: number; dur: number; fn: (t: number) => void; ease: (t: number) => number; res: () => void; kind?: Ease }
/** short effects that play alongside the tweens */
/** how far into the fist pump pose (0..1) at fist-pump progress p (-1: none): in over 20%, out over the last 22% */
const fistAmount = (p: number) => p < 0 ? 0 : ease(Math.min(1, p / 0.2)) * ease(Math.min(1, (1 - p) / 0.22));
/** the hand jive: one pose per beat for [left pod, right pod], each [x, height, z, tilt (about x: π/2 points the pod
 * up), lean (about z)], in the bot's own frame (front is -z); the poses before the first and after the last are the pods'
 * resting places. Pat the knees, clap, pass one hand over the other and back, knock fists, thumbs over the shoulders. */
type Frame = [number[], number[], number[]?];
const JIVE: Frame[] = (() => {
  const pat = (h: number): Frame => [[-0.36, h, -0.3, 0], [0.36, h, -0.3, 0]];
  const clap = (w: number): Frame => [[-w, 0.4, -0.42, 0], [w, 0.4, -0.42, 0]];
  const over = (top: number): Frame => [[-0.03, top ? 0.36 : 0.46, -0.42, 0], [0.03, top ? 0.46 : 0.36, -0.42, 0]];
  const knock = (w: number): Frame => [[-w, 0.42, -0.42, Math.PI / 2], [w, 0.42, -0.42, Math.PI / 2]];
  const thumb = (side: number, h: number): Frame => side
    ? [[-0.36, 0.32, -0.32, 0], [0.38, h, -0.02, Math.PI * 0.75, -0.4]] : [[-0.38, h, -0.02, Math.PI * 0.75, 0.4], [0.36, 0.32, -0.32, 0]];
  return [pat(0.28), pat(0.18), pat(0.28), pat(0.18), clap(0.2), clap(0.07), clap(0.2), clap(0.07),
    over(0), over(1), over(0), over(1), knock(0.16), knock(0.07), knock(0.16), knock(0.07),
    thumb(0, 0.66), thumb(0, 0.6), thumb(1, 0.66), thumb(1, 0.6)];
})();
/** the dab: the right pod comes up across the face (the bot ducks its head into it, leaning that way) while the left
 * shoots up and out to the side; [x, height, z, tilt, lean, yaw] per pod as in JIVE, plus the body's [bow, lean] */
const DAB: Frame[] = (() => {
  const prep: Frame = [[-0.36, 0.34, -0.3, 0], [0.36, 0.34, -0.3, 0]];
  const dab: Frame = [[-0.56, 0.78, -0.1, Math.PI / 2, 1.0], [0.04, 0.56, -0.4, 0, 0, Math.PI / 2], [-0.16, -0.24]];
  return [prep, dab, dab, dab, dab, dab, dab];
})();
const DAB_BEAT = 170;
/** the disco point (Saturday Night Fever): left pod on the hip, the right pointing up and across the body, then down
 * to the right hip, the body leaning with it */
const DISCO: Frame[] = (() => {
  const hip = [-0.42, 0.3, -0.12, 0];
  const up: Frame = [hip, [-0.1, 1.0, -0.28, Math.PI / 2, 0.6], [0, 0.12]];
  const down: Frame = [hip, [0.5, 0.22, -0.22, -Math.PI / 2, 0.4], [0, -0.08]];
  return [up, down, up, down, up, down, up];
})();
/** one beat of the hand jive (ms) */
const JIVE_BEAT = 190;
/** the dances a win can end with (besides the fist pump): poses, beat (ms) and how much the bot bobs on each beat */
const DANCES = {
  jive: { F: JIVE, beat: JIVE_BEAT, bob: 0.03 },
  dab: { F: DAB, beat: DAB_BEAT, bob: 0 },
  disco: { F: DISCO, beat: 577, bob: 0.02, snap: 0.3 }, // Stayin' Alive, 104 bpm: snap to each point, hold it
};
export type Dance = 'pump' | keyof typeof DANCES;
/** how long the fist pump after the win spin takes (ms) */
const PUMP_MS = 1500;
/** the win spin ends this many degrees off facing the camera straight on */
const WIN_FACE_OFFSET = -25;
type Fx = { t0: number; dur: number } & (
  | { kind: 'bump'; dir: number; spin: number }
  | { kind: 'judder' | 'shake' }
  | { kind: 'win'; w?: number }
  | { kind: 'pump'; side: number }
  | { kind: 'dance'; name: keyof typeof DANCES }
  | { kind: 'flash'; mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> }
  | { kind: 'blink'; lm: THREE.MeshStandardMaterial }
  | { kind: 'flicker'; id: number; out: boolean; ref: number; level: (t: number) => number; dim: number; off: THREE.Material[]; on: THREE.MeshStandardMaterial[]; ei: number[]; gi: number[] });
type SuccessResult = Extract<Result, { ok: true }>;

/** the same material set to write ref into the stencil buffer wherever it's drawn (0: changed in place; else a copy, kept) */
const stencilCopies = new WeakMap<THREE.Material, THREE.Material>();
function stencil(m: THREE.Material, ref: number): THREE.Material {
  const base: THREE.Material = m.userData.stencilOf || m;
  let out = base;
  if (ref) {
    out = stencilCopies.get(base) || base.clone();
    out.userData.stencilOf = base;
    stencilCopies.set(base, out);
  }
  return setStencil(out, ref);
}
function setStencil(m: THREE.Material, ref: number): THREE.Material {
  return Object.assign(m, { stencilWrite: true, stencilRef: ref, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp });
}
const stencilAll = (ms: THREE.Material[], ref: number) => ms.map(m => stencil(m, ref));

/** how long the crate that completes a level glows before the crates open (ms) */
const PRE_GLOW = 420;
/** a box landing on its pad flickers on like a fluorescent tube: a different pattern each time, as [ms from the start,
 * brightness] steps (a few blinks of different lengths and strengths, sometimes a dim flutter), ending fully lit */
function flickerSteps(): { steps: [number, number][]; dur: number } {
  const r = (a: number, b: number) => a + Math.random() * (b - a), steps: [number, number][] = [];
  let t = 0;
  for (let i = 0, n = 2 + Math.floor(Math.random() * 4); i < n; i++) {
    steps.push([t, r(0.25, 1)]); t += r(18, 75); // a blink on...
    steps.push([t, Math.random() < 0.25 ? r(0.08, 0.2) : 0]); t += r(25, 170); // ...and off (or nearly)
  }
  if (Math.random() < 0.6) for (let i = 0; i < 3; i++) { steps.push([t, r(0.55, 0.95)]); t += r(25, 55); } // a flutter as it catches
  steps.push([t, 1]);
  return { steps, dur: t + 20 };
}
const flickerAt = (steps: [number, number][], t: number) => { let v = 0; for (const [at, b] of steps) if (t >= at) v = b; return v; };
/** a box landing on its pad flickers on one time in FLICKER_ODDS; otherwise its glow fades in over FADE_IN ms.
 * Taken off its pad, it fades out over FADE_OUT ms */
const FLICKER_ODDS = 20, FADE_IN = 110, FADE_OUT = 400;
/** fading out: mostly off in the first 60ms, then the last of the glow dies away more slowly */
const fadeOut = (t: number) => t < 60 ? 1 - 0.75 * t / 60 : 0.25 * (1 - Math.min(1, (t - 60) / (FADE_OUT - 60))) ** 1.5;
/** how much darker a box is off its pad than on it (its lit colour is scaled by this as it fades) */
const lumOf = (c: string) => { const v = new THREE.Color(c); return 0.2126 * v.r + 0.7152 * v.g + 0.0722 * v.b; };
const dimOf = (k: number) => Math.min(1, lumOf(LOOK.crates[k][1]) / lumOf(LOOK.cratesOn[k][1]));
export const TIMING = { drive: 190, turn: 230, lift: 170, reach: 170, grab: 150, drop: 170, undo: 150 };

export class View {
  host: HTMLElement;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.OrthographicCamera;
  sun: THREE.DirectionalLight;
  world: THREE.Group;
  composer: EffectComposer;
  /** renders only the glowing things (everything else black) and blurs them; composer adds that on top */
  bloomComposer: EffectComposer;
  bloom: UnrealBloomPass;
  mix!: ShaderPass;
  quality: Quality = 'high';
  useBloom = true;
  game?: Game;
  /** camera angle in degrees (as level.yaw); 45 + 90k are the snapped views */
  yaw = 45;
  yawTo = 45;
  fitCy: number[] = [];
  tweens: Tween[] = [];
  fx: Fx[] = [];
  /** the bot as drawn: position, facing (degrees, as state.ang) and fork height, which tweens move towards the state */
  vis = { x: 0, y: 0, ang: 0, fork: 0 };
  /** a carried crate rises this much (world units) as it's picked up */
  lift = 0;
  /** after a put-down the arms drift back to riding height */
  relax = false;
  /** no blinking (while the level is being edited) */
  noBlink = false;
  /** the arms: 0 slid out in front (carrying), 1 stowed along the bot's sides; eases towards stowTo each frame */
  stow = 1;
  stowTo = 1;
  last = performance.now();
  crates = new Map<number, THREE.Group>();
  padMeshes: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  bot!: Bot;
  flashes!: THREE.Group;
  /** a soft, roundish shadow straight under a carried crate, so it's clear which square it's over */
  loadShadow = (() => {
    const t = canvasTex('loadShadow', (g, z) => {
      // a soft blob: a slightly squared circle with a long smooth falloff to its edge
      const d = g.createImageData(z, z);
      for (let y = 0; y < z; y++) for (let x = 0; x < z; x++) {
        const u = Math.abs((x + 0.5) / z * 2 - 1), v = Math.abs((y + 0.5) / z * 2 - 1);
        const r = Math.pow(u ** 3 + v ** 3, 1 / 3), k = Math.max(0, Math.min(1, (1 - r) / 0.75));
        d.data[(y * z + x) * 4 + 3] = Math.round(255 * k * k * (3 - 2 * k));
      }
      g.putImageData(d, 0, 0);
    }, 128);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, opacity: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }));
    m.rotation.x = -Math.PI / 2; m.renderOrder = 1; m.raycast = () => {};
    return m;
  })();

  constructor(host: HTMLElement, { quality = 'high' as Quality } = {}) {
    this.host = host;
    const renderer = this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, stencil: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = LOOK.light.exp;
    host.appendChild(renderer.domElement);
    const scene = this.scene = new THREE.Scene();
    scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = LOOK.light.env;
    scene.background = canvasTex('bg', (g, z) => {
      const r = g.createRadialGradient(z / 2, z * .38, 0, z / 2, z * .38, z * .62);
      r.addColorStop(0, LOOK.bg[0]); r.addColorStop(1, LOOK.bg[1]); g.fillStyle = r; g.fillRect(0, 0, z, z);
    }, 512);
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
    const hemi = new THREE.HemisphereLight('#ffffff', '#3a4250', LOOK.light.hemi);
    const sun = this.sun = new THREE.DirectionalLight('#ffffff', LOOK.light.sun);
    sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
    scene.add(hemi, sun, sun.target);
    this.world = new THREE.Group(); scene.add(this.world);
    // selective bloom: only materials marked with glow() get a halo, each in its own colour
    this.bloomComposer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
    this.bloomComposer.renderToScreen = false;
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), LOOK.bloom.strength, LOOK.bloom.radius, 0);
    this.bloomComposer.addPass(new RenderPass(scene, this.camera));
    this.bloomComposer.addPass(this.bloom);
    this.composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, stencilBuffer: true }));
    this.composer.addPass(new RenderPass(scene, this.camera));
    // the halo goes on after tone mapping, per channel, so a blue glow stays blue instead of washing to white
    this.composer.addPass(new OutputPass());
    this.composer.addPass(this.mix = new ShaderPass(new THREE.ShaderMaterial({
      uniforms: { baseTexture: { value: null }, bloomTexture: { value: this.bloomComposer.renderTarget2.texture } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform sampler2D baseTexture, bloomTexture; varying vec2 vUv;
        void main() {
          vec4 base = texture2D(baseTexture, vUv);
          // a NaN or infinity that got into the glow (comparisons with NaN are false) adds nothing, rather than a black blot
          vec3 g = texture2D(bloomTexture, vUv).rgb; g = vec3(g.r < 6e4 ? max(g.r, 0.0) : 0.0, g.g < 6e4 ? max(g.g, 0.0) : 0.0, g.b < 6e4 ? max(g.b, 0.0) : 0.0);
          vec3 b = 1.0 - exp(-g);
          gl_FragColor = vec4(base.rgb + b * (1.0 - base.rgb), base.a);
        }`,
    }), 'baseTexture'));
    this.setQuality(quality);
    new ResizeObserver(() => this.resize()).observe(host);
    renderer.setAnimationLoop(t => this.frame(t));
  }

  setQuality(q: Quality): void {
    this.quality = q;
    this.renderer.shadowMap.enabled = q !== 'low';
    this.useBloom = q !== 'low';
    if (this.game) this.load(this.game, true);
  }

  /* ---------- board ---------- */
  get g(): Game { if (!this.game) throw new Error('No level loaded'); return this.game; }
  wx(x: number): number { return x - this.g.w / 2 + 0.5; }
  wz(y: number): number { return y - this.g.h / 2 + 0.5; }

  /** build everything for a game (a new level, or after a reset) */
  load(game: Game, keepView = false): void {
    this.game = game;
    this.tweens = []; this.fx = []; this.clearBursts(); this.winTurn = 0;
    const world = this.world, S = game.state;
    world.clear();
    for (const k of game.floor) {
      const [x, y] = k.split(',').map(Number), t = floorTile();
      t.position.set(this.wx(x), 0, this.wz(y)); world.add(t);
    }
    // walls never move: one column per run of walls in a stack
    for (let y = 0; y < game.h; y++) for (let x = 0; x < game.w; x++) {
      const st = S.g[y][x];
      for (let i = 0; i < st.length;) {
        if (st[i] !== 'w') { i++; continue; }
        let n = 0; while (st[i + n] === 'w') n++;
        // which neighbours' walls end at the same height, so the trim outlines the whole wall top at that level
        const top = i + n, flat = (dx: number, dy: number) => { const o = S.g[y + dy]?.[x + dx]; return !!o && o[top - 1] === 'w' && o[top] !== 'w'; };
        const dirs = [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]];
        const same = dirs.reduce((m, [dx, dy], b) => m | (flat(dx, dy) ? 1 << b : 0), 0);
        // and which have a wall beside each block, so a face's corner lines stop where it carries on into a wall beside it
        const occ = [...Array(n)].map((_, j) => dirs.reduce((m, [dx, dy], b) => m | (S.g[y + dy]?.[x + dx]?.[i + j] === 'w' ? 1 << b : 0), 0));
        const m = wallModel(n, same, occ); m.position.x = this.wx(x); m.position.y += i * HU; m.position.z = this.wz(y); world.add(m);
        i += n;
      }
    }
    // fixed ramp halves never move either
    for (let y = 0; y < game.h; y++) for (let x = 0; x < game.w; x++) S.g[y][x].forEach((t, i) => {
      if (typeof t !== 'string' || t === 'w' || t === 'e') return;
      const m = rampHalfModel(t[0] === 'H' ? 1 : 0); m.position.set(this.wx(x), i * HU, this.wz(y)); m.rotation.y = -+t[1] * Math.PI / 2; world.add(m);
    });
    this.padMeshes = [];
    for (const p of game.pads.values()) {
      const m = padModel(p); m.userData.pad = p; world.add(m); this.padMeshes.push(m);
    }
    this.crates = new Map();
    const addCrate = (c: Crate) => { const m = crateModel(c); this.crates.set(c.id, m); world.add(m); };
    for (const row of S.g) for (const st of row) for (const t of st) if (isCrate(t)) addCrate(t);
    if (S.held) addCrate(S.held);
    this.bot = botModel(); world.add(this.bot.root);
    this.flashes = new THREE.Group(); world.add(this.flashes);
    world.add(this.loadShadow);
    // the stencil buffer tells the outline what hides the bot: everything writes 0 where it's drawn, the bot writes 1
    world.traverse(o => { if (o instanceof THREE.Mesh) for (const m of [o.material].flat()) if (m !== this.bot.ghost && m !== this.bot.ghostEyes) stencil(m, 0); });
    // (the bot's own materials are its alone, so they change in place: its eyes and lights keep animating)
    this.bot.root.traverse(o => { if (o instanceof THREE.Mesh && o.material !== this.bot.ghost && o.material !== this.bot.ghostEyes) for (const m of [o.material].flat()) setStencil(m, BOT_STENCIL); });
    if (!keepView) { this.yaw = this.yawTo = typeof game.level.yaw === 'number' ? game.level.yaw : 45; }
    this.sync();
    this.resize();
  }

  /** put every crate where the state says, and the bot there too (no animation) */
  sync(): void {
    const g = this.g, S = g.state;
    for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) S.g[y][x].forEach((t, i) => { if (isCrate(t)) this.placeCrate(t, x, y, i); });
    if (S.held) this.holdCrate(S.held);
    Object.assign(this.vis, { x: S.x, y: S.y, ang: S.ang, fork: S.fork });
    this.lift = 0; this.stow = this.stowTo = S.held ? 0 : 1;
    this.refreshPads(false);
  }
  /** where the bottom of a carried crate would be (world y) with no extra lift: held, by the slope ahead as drawBot
   * does it; empty, at fork height (fork: the fork height to use, default as drawn now) */
  armBase(held: boolean, fork = this.vis.fork): number {
    const g = this.g, v = this.vis, B = this.bot, a = rad(v.ang), ux = Math.cos(a), uy = Math.sin(a);
    const bx = v.x + 0.5, by = v.y + 0.5, bz = g.botSurfaceAt(bx, by, g.state.z);
    const fz = held ? Math.max(bz + fork, g.loadSurfaceAt(bx + ux, by + uy, bz + fork)) - bz : fork;
    return B.root.position.y + B.turn.position.y + (fz * HU) + B.load.position.y + this.world.position.y;
  }
  placeCrate(c: Crate, x: number, y: number, layer: number): void {
    const m = this.crates.get(c.id)!;
    if (m.parent !== this.world) { this.world.add(m); this.carried(m, false); }
    m.position.set(this.wx(x), layer * HU, this.wz(y));
    m.rotation.set(0, -c.r * Math.PI / 2, 0);
  }
  holdCrate(c: Crate): void {
    const m = this.crates.get(c.id)!, S = this.g.state;
    this.bot.load.add(m);
    this.carried(m, true);
    m.position.set(0, 0, 0);
    m.rotation.set(0, -(c.r - S.d) * Math.PI / 2, 0);
  }
  /** a carried crate draws as part of the bot (stencil 1) and gets the outline too; set down, it's back to normal */
  carried(m: THREE.Group, on: boolean): void {
    m.traverse(o => {
      if (!(o instanceof THREE.Mesh) || o.material === this.bot.ghost || o.material === this.bot.ghostEyes) return;
      if (on && !o.userData.ghost) {
        o.userData.ghost = new THREE.Mesh(o.geometry, this.bot.ghost); o.userData.ghost.renderOrder = 5; o.userData.ghost.userData.isGhost = true;
      }
      if (o.userData.isGhost) return;
      const mats = [o.material].flat().map(mm => stencil(mm, on ? BOT_STENCIL : 0));
      o.material = Array.isArray(o.material) ? mats : mats[0];
    });
    m.traverse(o => { if (o.userData.ghost) { if (on) o.add(o.userData.ghost); else o.userData.ghost.removeFromParent(); } });
  }
  /** crates on their pads turn yellow; the pads under them glow brighter */
  /** boxes lit on their pads now (to see which have just landed) */
  private litIds = new Set<number>();
  refreshPads(flicker = true): number {
    const g = this.g, S = g.state, lit = new Set<number>();
    // every crate starts unlit (a carried one keeps writing the bot's stencil value); those on their pads light up below
    for (const [id, m] of this.crates) if (m.userData.box) m.userData.box.material = stencilAll(crateMats(this.crateById(id), false), S.held?.id === id ? BOT_STENCIL : 0);
    let n = 0;
    for (const pm of this.padMeshes) {
      const p: Pad = pm.userData.pad, st = S.g[p.y][p.x];
      let b = 0; while (st[b] === 'w') b++;
      pm.position.set(this.wx(p.x), b * HU + 0.004, this.wz(p.y));
      const ok = g.padOK(p.x, p.y);
      const c = st[b];
      if (ok && isCrate(c)) {
        n++; lit.add(c.id);
        const m = this.crates.get(c.id)!, box = m.userData.box as THREE.Mesh | undefined;
        if (!box) continue;
        box.material = stencilAll(crateMats(c, true), 0);
        // just landed: fade in quickly, now and then flicker on (its own copy of the lit materials, so only this box changes)
        if (flicker && !this.litIds.has(c.id) && !this.fx.some(f => f.kind === 'flicker' && f.id === c.id && !f.out)) {
          this.fx = this.fx.filter(f => f.kind !== 'flicker' || f.id !== c.id);
          if (Math.random() < 1 / FLICKER_ODDS) { const { steps, dur } = flickerSteps(); this.glowFx(c, false, 0, dur, t => flickerAt(steps, t)); }
          else this.glowFx(c, false, 0, FADE_IN, t => Math.min(1, t / FADE_IN));
        }
      }
      pm.userData.ok = ok;
    }
    // a box that left its pad mid-flicker stops flickering (and one back on its pad stops fading out)
    this.fx = this.fx.filter(f => f.kind !== 'flicker' || (f.out ? !lit.has(f.id) && f.ref === (S.held?.id === f.id ? BOT_STENCIL : 0) : lit.has(f.id)));
    // just taken off its pad: fade out, a little slower than it came on
    if (flicker) for (const id of this.litIds) if (!lit.has(id) && this.crates.get(id)?.userData.box)
      this.glowFx(this.crateById(id), true, S.held?.id === id ? BOT_STENCIL : 0, FADE_OUT, fadeOut);
    this.litIds = lit;
    return n;
  }
  /** a box's glow coming on (or going off), as level(ms) from 0 to 1, drawn with its own copy of the lit materials */
  private glowFx(c: Crate, out: boolean, ref: number, dur: number, level: (t: number) => number): void {
    const on = crateMats(c, true).map(x => setStencil(x.clone(), ref) as THREE.MeshStandardMaterial);
    this.fx.push({ kind: 'flicker', id: c.id, out, ref, level, dim: dimOf(c.k || 0), t0: performance.now(), dur, on, off: stencilAll(crateMats(c, false), ref),
      ei: on.map(x => x.emissiveIntensity), gi: on.map(x => (typeof x.userData.glow === 'object' ? x.userData.glow.i : 1)) });
  }
  crateById(id: number): Crate {
    const S = this.g.state;
    if (S.held && S.held.id === id) return S.held;
    for (const row of S.g) for (const st of row) for (const t of st) if (isCrate(t) && t.id === id) return t;
    throw new Error('No crate ' + id);
  }

  /* ---------- animation ---------- */
  get busy(): boolean { return this.tweens.length > 0; }
  tween(dur: number, fn: (t: number) => void, { ease: e = 'inout' as Ease, delay = 0 } = {}): Promise<void> {
    // a move that follows straight on from the last one starts where it ended, so held moves run on without a hitch
    const now = performance.now(), t0 = !this.tweens.length && now - this.lastEnd < 60 ? this.lastEnd : now;
    return new Promise<void>(res => this.tweens.push({ t0: t0 + delay, dur, fn, ease: EASE[e], res, kind: e }));
  }
  lastEnd = 0;

  /** the key or button for a held move was let go: a move speeding up or cruising (ease in / lin) eases to a stop
   * instead, from its current speed, as in the prototype */
  easeOut(): void {
    const tw = this.tweens[0];
    if (!tw || (tw.kind !== 'in' && tw.kind !== 'lin')) return;
    const now = performance.now(), p = Math.max(0, Math.min(1, (now - tw.t0) / tw.dur)), e = tw.ease(p), r = 1 - e;
    if (r <= 0) return;
    const v = (tw.kind === 'in' ? 2 * p : 1) / tw.dur, fn = tw.fn, out = EASE.out;
    Object.assign(tw, { t0: now, dur: v > 0 ? Math.min(300, Math.max(60, 2 * r / v)) : 170, ease: (t: number) => e + r * out(t), kind: 'out', fn });
  }

  /** animate a successful action. res = game.do(a). ease: inout (default), or in / lin / out for hold-to-drive */
  async play(a: Action, res: SuccessResult, { ease: e = 'inout' as Ease } = {}): Promise<void> {
    const S = this.g.state, P = res.prev, v = this.vis;
    if (a === 'fwd' || a === 'back') {
      const x0 = v.x, y0 = v.y, dur = TIMING.drive * (e === 'in' || e === 'out' ? 2 : 1); // speeding up from rest, or slowing to a stop, takes twice as long
      await this.tween(dur, t => { v.x = x0 + (S.x - x0) * t; v.y = y0 + (S.y - y0) * t; }, { ease: e });
      return;
    }
    if (a === 'left' || a === 'right') {
      const a0 = v.ang, lm = this.bot.lights[a === 'left' ? 0 : 1];
      this.blink(lm); // the light on that side flashes as soon as the turn starts
      await this.tween(TIMING.turn * (e === 'in' || e === 'out' ? 2 : 1), t => { v.ang = a0 + (S.ang - a0) * t; }, { ease: e });
      return;
    }
    if (a === 'grab' && !P.held) { // pick-up: forks to the crate, then lift it onto them
      const c = S.held!, m = this.crates.get(c.id)!;
      if (P.fork !== S.fork) { const f0 = v.fork; await this.tween(TIMING.lift, t => { v.fork = f0 + (S.fork - f0) * t; }); }
      // the arms slide out under the crate, dipping to it if it sits lower than they ride (on a ramp the bot rides
      // up the slope, but the crate is on the flat), then lift it smoothly to carrying height
      const y0 = m.getWorldPosition(new THREE.Vector3()).y, l0 = this.lift;
      this.relax = false;
      this.stowTo = 0; await this.tween(TIMING.reach, t => { this.lift = l0 + (Math.min(0, y0 - this.armBase(false)) - l0) * t; });
      this.holdCrate(c);
      const l1 = y0 - this.armBase(true); // now carried, the arms ride by the slope ahead: keep the crate where it was
      await this.tween(TIMING.grab * (1 + Math.abs(l1) * 3), t => { this.lift = l1 * (1 - t) + 0.05 * Math.sin(t * Math.PI / 2); m.position.y = 0; });
      this.refreshPads();
      return;
    }
    if (a === 'grab') { // put-down: the forks lower if they need to and the crate settles onto the stack
      const c = P.held!, fx = S.x + DX[S.d], fy = S.y + DY[S.d], layer = S.g[fy][fx].findIndex(t => isCrate(t) && t.id === c.id), m = this.crates.get(c.id)!;
      const from = m.getWorldPosition(new THREE.Vector3()).y;
      this.placeCrate(c, fx, fy, layer);
      // the arms lower with the crate all the way down, even below their riding height (as when it's set down off
      // a ramp onto the flat), then drift back while they slide home
      const to = m.position.y, f0 = v.fork, l0 = from - this.armBase(false), l1 = Math.min(0, to - this.armBase(false, S.fork));
      if (c.rg && S.fork === P.fork && from - to > HU * 0.6) {
        // a rugged box dropped from a height: the arms just slide back from under it and it falls, with a little bounce
        this.relax = true; this.stowTo = 1;
        // (raw timing: free fall, y = ½gt², not eased, and not cut short when a held key is let go)
        // it lands a touch unevenly: one bottom edge (at random) stays down and the far side kicks up and settles
        const G = 20, d = from - to, fall = Math.sqrt(2 * d / G) * 1000, hold = 100, bounce = 260, total = hold + fall + bounce;
        const q0 = m.quaternion.clone(), p0 = m.position.clone(), side = Math.floor(Math.random() * 4);
        const pivot = new THREE.Vector3(DX[side] * 0.45, 0, DY[side] * 0.45), axis = new THREE.Vector3(DY[side], 0, -DX[side]);
        const tilt = new THREE.Quaternion(), rp = new THREE.Vector3();
        await this.tween(total, t => {
          const ms = t * total;
          if (ms < hold) m.position.y = from;
          else if (ms < hold + fall) { const u = (ms - hold) / 1000; m.position.y = Math.max(to, from - G / 2 * u * u); }
          else {
            const b = (ms - hold - fall) / bounce, a = 0.09 * Math.sin(Math.min(1, b * 1.6) * Math.PI) * (b < 0.62 ? 1 : 0) + 0.025 * Math.sin(Math.max(0, b - 0.62) / 0.38 * Math.PI);
            tilt.setFromAxisAngle(axis, a); m.quaternion.copy(tilt).multiply(q0);
            rp.copy(pivot).applyQuaternion(tilt); m.position.set(p0.x + pivot.x - rp.x, to + pivot.y - rp.y, p0.z + pivot.z - rp.z);
          }
        }, { ease: 'raw' });
        m.quaternion.copy(q0); m.position.copy(p0); m.position.y = to;
        this.lastDrop = c.id;
        this.refreshPads();
        return;
      }
      this.relax = false;
      await this.tween(TIMING.drop * (1 + Math.max(0, -l1) * 3), t => { m.position.y = from + (to - from) * t; v.fork = f0 + (S.fork - f0) * t; this.lift = l0 + (l1 - l0) * t; });
      this.relax = true; // the arms drift back up to riding height as they stow
      this.stowTo = 1; // the arms slide back while the bot carries on
      this.lastDrop = c.id;
      this.refreshPads();
      return;
    }
    // raise / lower
    const f0 = v.fork;
    await this.tween(TIMING.lift, t => { v.fork = f0 + (S.fork - f0) * t; });
  }

  /** after undo or anything that jumps the state: glide the bot there, put the crates straight in place */
  async jump(): Promise<void> {
    const S = this.g.state, v = this.vis, f = { ...v };
    const cut = this.tweens; this.tweens = []; this.lift = 0;
    for (const tw of cut) tw.res(); // anything waiting on a cut animation carries on
    for (const m of this.crates.values()) m.removeFromParent();
    const s0 = this.stow;
    this.clearBursts();
    this.sync();
    Object.assign(v, f); this.stow = s0; // the arms ease out or back to match
    await this.tween(TIMING.undo, t => { v.x = f.x + (S.x - f.x) * t; v.y = f.y + (S.y - f.y) * t; v.ang = f.ang + (S.ang - f.ang) * t; v.fork = f.fork + (S.fork - f.fork) * t; });
  }

  /** undoing a rugged box's drop from a height: the drop in reverse. The box rises from where it landed, slowing as if
   * thrown up (the fall's free fall run backwards), then the arms slide back out under it. Returns false (and does
   * nothing) when it wasn't a drop from a height, for jump() to handle. */
  async undoDrop(c: Crate, x: number, y: number, layer: number): Promise<boolean> {
    const hy = this.armBase(true) - this.world.position.y + 0.04, ly = layer * HU, d = hy - ly; // (+ the carried box's riding lift)
    if (d < HU * 0.6) return false;
    const cut = this.tweens; this.tweens = []; this.lift = 0;
    for (const tw of cut) tw.res();
    this.clearBursts();
    this.sync(); // everything as it is now, the box on the forks
    const m = this.crates.get(c.id)!;
    this.placeCrate(c, x, y, layer); // back where it landed, for the rise
    this.stow = this.stowTo = 1; this.relax = true;
    const G = 20, rise = Math.sqrt(2 * d / G) * 1000, pause = 60;
    await this.tween(rise + pause, t => {
      const u = Math.max(0, (t * (rise + pause) - pause)) / 1000, T = rise / 1000;
      m.position.y = ly + d - G / 2 * (T - Math.min(u, T)) ** 2;
    }, { ease: 'raw' });
    this.holdCrate(c);
    this.relax = false; this.stowTo = 0; // and the arms slide back out under it
    this.refreshPads();
    await new Promise(r => setTimeout(r, 140));
    return true;
  }

  /** a refused action: the cells that block it flash red, and the bot jolts, wobbles, shakes its head or judders its forks */
  refuse(a: Action, r: Refusal): void {
    const S = this.g.state, now = performance.now();
    for (const [x, y] of r.cells || []) this.flash(x, y);
    if (a === 'grab' && S.held) this.fx.push({ kind: 'shake', t0: now, dur: 600 });
    else if (a === 'grab' || a === 'lift' || a === 'raise' || a === 'lower') this.fx.push({ kind: 'judder', t0: now, dur: 450 });
    else this.fx.push({ kind: 'bump', t0: now, dur: 260, dir: r.dir || 0, spin: r.spin || 0 });
  }
  flash(x: number, y: number): void {
    const g = this.g, R = g.inb(x, y) ? g.rampAt(x, y) : null;
    const z = !g.inb(x, y) ? 0 : R ? R.b + R.part * 0.5 + 0.5 : g.top(x, y);
    const f = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 0.96), new THREE.MeshBasicMaterial({ color: LOOK.flash, transparent: true, opacity: 0.7, depthWrite: false, toneMapped: false }));
    f.rotation.x = -Math.PI / 2; f.position.set(this.wx(x), z * HU + 0.02, this.wz(y)); f.renderOrder = 3;
    this.flashes.add(f);
    this.fx.push({ kind: 'flash', mesh: f, t0: performance.now(), dur: 600 });
  }
  blink(lm: THREE.MeshStandardMaterial): void { this.fx.push({ kind: 'blink', lm, t0: performance.now(), dur: 650 }); }

  /** every pad filled: the bot hops and spins, the pads pulse */
  /** level complete: the bot spins, the pads pulse, and one by one each crate on a pad opens and sends up a beam of light
   * (the beams stay until the level changes or the state jumps) */
  bursts: { b: Burst; t0: number; box: THREE.Mesh; c: Crate; dark?: boolean; pulse?: { mats: THREE.MeshStandardMaterial[]; ei: number[]; gi: number[] } }[] = [];
  /** the crate put down last (the one that completes a level glows brightly for a moment before the crates open) */
  lastDrop = -1;
  celebrate(): void {
    const now = performance.now(), S = this.g.state;
    this.clearBursts();
    const found: { c: Crate; m: THREE.Object3D }[] = [];
    for (const pm of this.padMeshes) {
      const p: Pad = pm.userData.pad, st = S.g[p.y][p.x];
      let b = 0; while (st[b] === 'w') b++;
      const c = st[b];
      if (!isCrate(c) || c.ramp) continue;
      found.push({ c, m: this.crates.get(c.id)! });
    }
    // the last crate down flares up first, then opens; the others follow one by one
    // (if it's still flickering on, the flare waits until it's lit)
    const last = found.findIndex(f => f.c.id === this.lastDrop), fl = this.fx.find(f => f.kind === 'flicker' && f.id === this.lastDrop);
    const pre = last >= 0 ? PRE_GLOW + (fl ? Math.max(0, fl.t0 + fl.dur - now) : 0) : 0;
    if (last > 0) found.unshift(...found.splice(last, 1));
    found.forEach(({ c, m }, i) => {
      const burst = crateBurst(c), box: THREE.Mesh = m.userData.box;
      m.add(burst.root);
      let pulse;
      if (i === 0 && pre) { // its own copy of the materials, so only this crate flares
        const mats = (stencilAll(crateMats(c, true), 0) as THREE.MeshStandardMaterial[]).map(x => x.clone());
        box.material = mats;
        pulse = { mats, ei: mats.map(x => x.emissiveIntensity), gi: mats.map(x => (x.userData.glow?.i ?? 1)) };
      }
      this.bursts.push({ b: burst, t0: now + pre + i * 120, box, c, pulse });
      burst.update(0); burst.root.visible = false;
    });
    // once every crate has burst open, the bot does its celebration hop and spin
    this.cheer(now + pre + Math.max(0, found.length - 1) * 120 + 350);

  }
  clearBursts(): void { for (const { b, box } of this.bursts) { b.dispose(); box.visible = true; } this.bursts = []; }

  /* ---------- camera ---------- */
  /** step to the next snapped view (45 + 90k degrees) in direction s (-1 / 1), even after free rotation */
  snapView(s: number): void {
    const f = (this.yawTo - 45) / 90, k = s > 0 ? Math.floor(f + 1e-3) + 1 : Math.ceil(f - 1e-3) - 1;
    this.yawTo = 45 + 90 * k;
  }
  setYaw(y: number, instant = false): void { this.yawTo = y; if (instant) this.yaw = y; }

  resize(): void {
    if (!this.game) return;
    const w = this.host.clientWidth, h = this.host.clientHeight, g = this.game;
    if (!w || !h) return;
    this.renderer.setSize(w, h); this.composer.setSize(w, h); this.bloomComposer.setSize(w, h);
    // the floor tiles, each as a column from under the floor to above its stack (room for the bot or a raised box), so a
    // board with holes or an odd shape is fitted by the tiles it has, not by its bounding rectangle
    const cols: [number, number, number][] = [];
    for (const k of g.floor) {
      const [x, y] = k.split(',').map(Number);
      cols.push([x - g.w / 2, y - g.h / 2, Math.max((g.state.g[y][x].length + 1) * HU, 1.2) + 0.1]);
    }
    // the board's size on screen at each of the four snapped views; the camera fits the largest, so it doesn't zoom as it turns
    let bw = 0, bh = 0; this.fitCy = [];
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + k * Math.PI / 2, rx = Math.cos(a), rz = -Math.sin(a);
      const ux = -Math.sin(a) * Math.sin(EL), uy = Math.cos(EL), uz = -Math.cos(a) * Math.sin(EL);
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (const [cx, cz, top] of cols) for (const X of [cx, cx + 1]) for (const Z of [cz, cz + 1]) for (const Y of [-0.5, top]) {
        const px = X * rx + Z * rz, py = X * ux + Y * uy + Z * uz;
        x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
      }
      // the camera stays centred across the board's middle
      bw = Math.max(bw, 2 * Math.max(-x0, x1)); bh = Math.max(bh, y1 - y0); this.fitCy.push((y0 + y1) / 2);
    }
    const asp = w / h, m = 1.06; let vw = bw * m, vh = bh * m;
    if (vw / vh > asp) vh = vw / asp; else vw = vh * asp;
    Object.assign(this.camera, { left: -vw / 2, right: vw / 2, top: vh / 2, bottom: -vh / 2 });
    this.camera.updateProjectionMatrix();
    const s = Math.max(g.w, g.h) * 0.9 + 2;
    Object.assign(this.sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 0.5, far: 60 });
    this.sun.shadow.camera.updateProjectionMatrix();
  }
  placeCamera(): void {
    const az = rad(this.yaw), q = (((az - Math.PI / 4) / (Math.PI / 2)) % 4 + 4) % 4, k0 = Math.floor(q), f = q - k0;
    const cy = this.fitCy[k0] * (1 - f) + this.fitCy[(k0 + 1) % 4] * f, d = 40;
    const t = new THREE.Vector3(-Math.sin(az) * Math.sin(EL) * cy, Math.cos(EL) * cy, -Math.cos(az) * Math.sin(EL) * cy);
    this.camera.position.set(t.x + Math.sin(az) * Math.cos(EL) * d, t.y + Math.sin(EL) * d, t.z + Math.cos(az) * Math.cos(EL) * d);
    this.camera.lookAt(t);
    const la = az + 0.75;
    this.sun.position.set(Math.sin(la) * 12, 16, Math.cos(la) * 12);
  }

  /* ---------- each frame ---------- */
  frame(now: number): void {
    if (!this.game || !this.fitCy.length) return;
    const dt = Math.min(0.05, (now - this.last) / 1000); this.last = now;
    // tweens run one after another
    while (this.tweens.length) {
      const tw = this.tweens[0], p = Math.max(0, Math.min(1, (now - tw.t0) / tw.dur));
      tw.fn(tw.ease(p));
      if (p < 1) break;
      this.tweens.shift();
      this.lastEnd = tw.t0 + tw.dur;
      if (this.tweens[0]) this.tweens[0].t0 = this.lastEnd;
      tw.res();
    }
    this.yaw += (this.yawTo - this.yaw) * Math.min(1, dt * 10);
    if (Math.abs(this.yawTo - this.yaw) < 0.01) this.yaw = this.yawTo;
    this.placeCamera();
    this.drawBot(now, dt);
    const pn = performance.now(); // the same clock celebrate() used
    for (const x of this.bursts) {
      x.b.root.visible = pn >= x.t0;
      if (x.pulse && pn < x.t0) { // the winning crate swells brighter, then opens at its brightest
        if (pn >= x.t0 - PRE_GLOW) x.box.material = x.pulse.mats;
        const k = Math.sin(Math.max(0, 1 - (x.t0 - pn) / PRE_GLOW) * Math.PI / 2) ** 2;
        x.pulse.mats.forEach((m, j) => { m.emissiveIntensity = x.pulse!.ei[j] * (1 + 3 * k); if (m.userData.glow && typeof m.userData.glow === 'object') m.userData.glow.i = Math.round(x.pulse!.gi[j] * (1 + 2 * k) * 10) / 10; } /* steps of 0.1: each step is a cached glow material */);
      }
      if (pn < x.t0) continue;
      // as it opens, the crate stops glowing: the light is in the beam now
      if (!x.dark) { x.dark = true; x.box.visible = false; } // the hollow opened crate takes its place
      x.b.update((pn - x.t0) / 1000);
    }
    if (this.useBloom) { this.renderGlow(); this.composer.render(); } else this.renderer.render(this.scene, this.camera);
  }

  /** the bloom pass: glowing materials as they are (or as their flat glow colour), the rest black so it still hides
   * what's behind it; see-through things that don't glow are left out */
  private black = new THREE.MeshBasicMaterial({ color: 0x000000 });
  private glowMats = new Map<string, THREE.MeshBasicMaterial>();
  private glowSwap = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private glowHidden: THREE.Object3D[] = [];
  glowMat(m: THREE.Material): THREE.Material | null {
    const g = m.userData.glow as Glow | undefined;
    if (!g) return m.transparent ? null : this.black;
    if (g === true) return m;
    const key = g.c + ':' + g.i;
    let out = this.glowMats.get(key);
    if (!out) {
      out = new THREE.MeshBasicMaterial({ color: new THREE.Color(g.c).multiplyScalar(g.i), toneMapped: false });
      this.glowMats.set(key, out);
    }
    return out;
  }
  renderGlow(): void {
    const scene = this.scene, bg = scene.background, sh = this.renderer.shadowMap.autoUpdate;
    scene.traverse(o => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.visible) return;
      const was = m.material;
      if (Array.isArray(was)) {
        const now = was.map(x => this.glowMat(x));
        if (now.every(x => x === null)) { m.visible = false; this.glowHidden.push(m); return; }
        this.glowSwap.set(m, was); m.material = now.map(x => x || this.black);
      } else {
        const now = this.glowMat(was);
        if (!now) { m.visible = false; this.glowHidden.push(m); return; }
        if (now !== was) { this.glowSwap.set(m, was); m.material = now; }
      }
    });
    scene.background = null; this.renderer.shadowMap.autoUpdate = false;
    this.bloomComposer.render();
    scene.background = bg; this.renderer.shadowMap.autoUpdate = sh;
    for (const [m, was] of this.glowSwap) m.material = was;
    for (const o of this.glowHidden) o.visible = true;
    this.glowSwap.clear(); this.glowHidden.length = 0;
  }

  drawBot(now: number, dt = 0.016): void {
    const g = this.g, S = g.state, v = this.vis, B = this.bot;
    let jolt = 0, spin = 0, judder = 0, shake = 0, hop = 0, whirl = 0, padPulse = 0, narrow = 0;
    let pumpP = -1, pumpSide = 1, danceP = -1, dance: keyof typeof DANCES = 'jive';
    this.fx = this.fx.filter(f => {
      const p = (now - f.t0) / f.dur;
      if (p < 0) return true; // not started yet
      if (p >= 1) {
        if (f.kind === 'win') { this.winTurn = (f.w ?? 360) % 360; this.winAt = [S.x, S.y, S.ang].join(); } // stay facing the way the spin ended
        if (f.kind === 'flash') { f.mesh.removeFromParent(); f.mesh.geometry.dispose(); f.mesh.material.dispose(); }
        if (f.kind === 'blink') for (const m of [f.lm, ...(f.lm.userData.links || [])]) m.emissiveIntensity = m.userData.base ?? 0.3;
        if (f.kind === 'flicker') { const box = this.crates.get(f.id)?.userData.box as THREE.Mesh | undefined; if (box && (box.material === f.on || box.material === f.off)) box.material = stencilAll(crateMats(this.crateById(f.id), !f.out), f.ref); f.on.forEach(m => m.dispose()); }
        return false;
      }
      if (f.kind === 'bump') { jolt += f.dir * Math.sin(p * Math.PI) * 0.09; spin += f.spin * Math.sin(p * Math.PI) * 8; }
      if (f.kind === 'judder') judder += Math.sin(p * Math.PI * 4) * (1 - p) * 0.09;
      if (f.kind === 'shake') { shake += Math.sin(p * Math.PI * 6) * (1 - p * 0.7) * 0.45; narrow = Math.max(narrow, Math.min(1, p * 6, (1 - p) * 4)); } // the eyes narrow while it shakes its head
      if (f.kind === 'flash') f.mesh.material.opacity = 0.7 * (1 - p);
      if (f.kind === 'flicker') {
        const box = this.crates.get(f.id)?.userData.box as THREE.Mesh | undefined, b = f.level(now - f.t0);
        if (box && !this.bursts.some(x => x.box === box && x.pulse && now >= x.t0 - PRE_GLOW)) {
          if (b < 0.05) box.material = f.off;
          else {
            box.material = f.on;
            f.on.forEach((m, j) => { m.emissiveIntensity = f.ei[j] * b; m.color.setScalar(f.dim + (1 - f.dim) * b); if (typeof m.userData.glow === 'object') m.userData.glow.i = Math.round(f.gi[j] * b * 10) / 10; });
          }
        }
      }
      if (f.kind === 'blink') { const k = Math.abs(Math.cos(p * Math.PI * 2)) * Math.sqrt(1 - p); /* full at once, a second flash, then fading */ f.lm.emissiveIntensity = (f.lm.userData.base ?? 0.3) + 3 * k * (f.lm.userData.gain ?? 1); for (const m of f.lm.userData.links || []) m.emissiveIntensity = m.userData.base + 2.5 * k * (m.userData.gain ?? 1); }
      if (f.kind === 'pump') { pumpP = p; pumpSide = f.side; }
      if (f.kind === 'dance') {
        danceP = p; dance = f.name; const D = DANCES[f.name], b = p * (D.F.length + 1);
        hop += D.bob * Math.abs(Math.sin(Math.PI * b));
        if (f.name === 'jive') shake += 0.18 * Math.sin(Math.PI * b / 2) * fistAmount(p); // the jive sways its head to the beat
      }
      if (f.kind === 'win') {
        // one full spin and a bit, ending facing the camera, a little to one side (Paul 2026-12-21)
        if (f.w == null) { this.winTurn = 0; const to = 90 - this.yaw + WIN_FACE_OFFSET, d = ((to - v.ang) % 360 + 540) % 360 - 180; f.w = 360 + d; }
        hop = Math.sin(Math.min(1, p * 1.6) * Math.PI) * 0.35; whirl = ease(Math.min(1, p * 1.25)) * f.w; padPulse = Math.sin(p * Math.PI);
      }
      return true;
    });
    const a = rad(v.ang + spin), ux = Math.cos(a), uy = Math.sin(a);
    const bx = v.x + 0.5 + ux * jolt, by = v.y + 0.5 + uy * jolt, bz = g.botSurfaceAt(bx, by, g.state.z);
    B.root.position.set(this.wx(bx - 0.5), bz * HU + hop, this.wz(by - 0.5));
    // (until the bot moves again, after the test buttons: then it turns back to its real facing)
    if (this.winTurn && this.winAt !== [S.x, S.y, S.ang].join()) { const d = ((this.winTurn % 360) + 540) % 360 - 180; this.winTurn = Math.abs(d) < 1 ? 0 : d * (1 - Math.min(1, dt * 12)); }
    B.turn.rotation.y = -rad(v.ang + 90 + spin + whirl + this.winTurn);
    B.body.position.y = 0.012 * Math.sin(now / 1000 * 2.4);
    B.head.rotation.y = shake;
    // the occasional blink: every 4.2s, sometimes with one eye a little ahead of the other
    const shut = !this.noBlink && (now % 4200) > 4050, cyc = Math.floor(now / 4200), r = Math.sin(cyc * 78.233) * 43758.5453 % 1;
    const lag = Math.abs(r) > 0.5 ? Math.sign(r) * 45 : 0;
    const lid = (t: number) => { const d = Math.abs(t - 4060); return d < 75 ? 0.06 + d / 75 * 0.94 : 1; };
    const tc = this.noBlink ? 0 : now % 4200;
    B.eyes.scale.y = shut ? 0.15 : 1;
    const squint = 1 - 0.62 * fistAmount(pumpP) - 0.3 * fistAmount(danceP); // the fist pump's determined squint, the dances' happy one (no blinking meanwhile)
    B.setEyes(Math.min(squint < 1 ? 1 : lid(tc - Math.max(0, lag)), 1 - 0.45 * narrow, squint), Math.min(squint < 1 ? 1 : lid(tc + Math.min(0, lag)), 1 - 0.45 * narrow, squint));
    B.eyeM.emissiveIntensity = 1.6 + Math.sin(now / 1000 * 3) * 0.25;
    // the outline fades in while walls or crates hide the bot from the camera
    const hidden = this.botHidden(), op = B.ghost.opacity;
    B.ghost.opacity = op + ((hidden ? 0.4 : 0) - op) * 0.2;
    B.ghost.visible = B.ghost.opacity > 0.01;
    B.ghostEyes.opacity = B.ghost.opacity; B.ghostEyes.visible = B.ghost.visible;
    // the forks: a carried load rides at fork height, or on the slope in front if that's higher
    let fz = v.fork + judder;
    if (S.held && B.load.children.length) fz = Math.max(bz + v.fork, g.loadSurfaceAt(bx + ux, by + uy, bz + v.fork)) - bz;
    // where that height steps (the load reaching a box at the top of a ramp, say), ease across the step instead of jumping:
    // the step is taken up by an offset that dies away over about a quarter of a second
    const fzRel = fz - v.fork, fzJump = fzRel - this.fzLast; this.fzLast = fzRel; // (raise/lower moves v.fork: not a step)
    if (S.held && Math.abs(fzJump) > 0.08) this.fzOff -= fzJump;
    this.fzOff *= Math.exp(-dt * 12); if (Math.abs(this.fzOff) < 1e-3 || !S.held) this.fzOff = 0;
    fz += this.fzOff;
    if (this.relax) { this.lift *= 1 - Math.min(1, dt * 7); if (Math.abs(this.lift) < 1e-3) { this.lift = 0; this.relax = false; } }
    B.carriage.position.y = fz * HU + this.lift;
    // the carried crate's shadow on whatever is below it, darker and tighter the lower it rides
    const sh = this.loadShadow, load = B.load.children[0];
    if (S.held && load) {
      const p = load.getWorldPosition(new THREE.Vector3()), gx = p.x + g.w / 2, gy = p.z + g.h / 2, cx = Math.floor(gx), cy = Math.floor(gy);
      const onFloor = g.floor.has(cx + ',' + cy);
      // the surface below the load: under terrain (in a slot), that's the top of what's under the slot, not the terrain's top
      let surf = g.surfaceAt(gx, gy);
      const st = onFloor ? S.g[cy][cx] : [];
      if (surf * HU > p.y + 0.01 && Number.isInteger(surf)) { surf = Math.min(surf, Math.floor(p.y / HU + 0.01)); while (surf > 0 && st[surf - 1] === 'e') surf--; }
      const under = surf * HU, gap = Math.max(0, p.y - under);
      sh.visible = onFloor;
      sh.position.set(p.x, under + 0.006, p.z);
      const q = new THREE.Euler().setFromQuaternion(load.getWorldQuaternion(new THREE.Quaternion()), 'YXZ'); sh.rotation.set(-Math.PI / 2, 0, q.y);
      sh.material.opacity = 0.6 * Math.max(0.35, 1 - gap * 0.8);
      sh.scale.setScalar(1 + gap * 0.25);
    } else sh.visible = false;
    // the arms ease out or back; stowed, they ride a little higher, along the bot's sides
    this.stow += (this.stowTo - this.stow) * Math.min(1, dt * 16);
    if (Math.abs(this.stowTo - this.stow) < 0.002) this.stow = this.stowTo;
    const st = ease(this.stow);
    // stowed, the pods sit about a quarter of the way up the body; raised with nothing on them, about level with the
    // bottom of the eyes (Paul), not a whole block up where a load would ride
    const podY = st * (0.22 - 0.38 * Math.max(0, Math.min(1, fz)));
    B.pods.position.y = podY;
    if (danceP >= 0) { const D: { F: Frame[]; snap?: number } = DANCES[dance]; this.poseFrames(D.F, danceP, podY, D.snap); } else this.poseFist(pumpP, pumpSide, podY);
    for (const bk of B.armBacks) { bk.scale.setScalar(Math.max(0.001, st)); bk.visible = st > 0.01; } // a stowed pod lights its back
    if (LOOK.arms === 'c') { B.arms.position.set(0, podY, 0); B.arms.scale.set(1, 1, Math.max(0.001, 1 - st)); B.arms.visible = st < 0.995; } // light blades shrink into their pods
    else { B.arms.scale.set(1, 1, 1); B.arms.visible = true; B.arms.position.set(0, LOOK.arms === 'mast' ? st * 0.25 * HU : 0, st * ARM_STOW); } // forks ride up beside the bot; sleeves swallow the arms
    for (const pm of this.padMeshes) pm.material.color.setScalar(1.35 + (pm.userData.ok ? 0.5 : 0) + padPulse * 0.8);
  }

  /** the bot's celebration from winT: a hop and spin that ends facing the camera, then a fist pump (see poseFist). Also
   * played by the test button. */
  cheer(winT = performance.now(), dance?: Dance): void {
    // a move after the spin only one time in three (Paul 2026-12-22): the fist pump or a dance; otherwise just the spin
    const all: Dance[] = ['pump', ...Object.keys(DANCES) as (keyof typeof DANCES)[]];
    this.fx = this.fx.filter(f => f.kind !== 'win' && f.kind !== 'pump' && f.kind !== 'dance');
    this.fx.push({ kind: 'win', t0: winT, dur: 1400 });
    if (dance === undefined && Math.random() >= 1 / 3) return;
    dance ??= all[Math.floor(Math.random() * all.length)];
    const side = 1, danceT = winT + 1400 + 80;
    if (dance !== 'pump') { const D = DANCES[dance]; this.fx.push({ kind: 'dance', name: dance, t0: danceT, dur: (D.F.length + 1) * D.beat }); return; }
    this.fx.push({ kind: 'pump', side, t0: danceT, dur: PUMP_MS });
    this.fx.push({ kind: 'blink', lm: this.bot.lights[side], t0: danceT + 0.3 * PUMP_MS, dur: 650 });
  }
  /** a dance from poses (p 0..1): both pods run through the frames, one per beat, easing from each to the next, from
   * and back to their resting places (snap: the part of a beat the move takes, the rest is a hold); a frame's third entry leans the body. The jive's bob and head sway are in
   * drawBot. */
  poseFrames(F: Frame[], p: number, podY: number, snap = 1): void {
    const B = this.bot, n = F.length + 1, b = Math.min(n - 1e-6, Math.max(0, p * n)), k = Math.floor(b), t = ease(Math.min(1, (b - k) / snap));
    const at = (j: number, i: number): number[] => { const q = j < 0 || j >= F.length ? null : F[j][i]; return q ? [q[0], q[1] - podY, q[2], q[3] ?? 0, q[4] ?? 0, q[5] ?? 0] : [(i ? 1 : -1) * ARM_X, 0.04, -0.05, 0, 0, 0]; };
    B.podSides.forEach((g, i) => {
      const a = at(k - 1, i), c = at(k, i), v = a.map((x, j) => x + (c[j] - x) * t);
      g.position.set(v[0], v[1], v[2]); g.rotation.set(v[3], v[5], v[4]);
    });
    const lean = (j: number) => (j >= 0 && j < F.length && F[j][2]) || [0, 0], l0 = lean(k - 1), l1 = lean(k);
    B.body.rotation.set(l0[0] + (l1[0] - l0[0]) * t, 0, l0[1] + (l1[1] - l0[1]) * t);
    B.turn.rotation.y += (l0[2] ?? 0) + ((l1[2] ?? 0) - (l0[2] ?? 0)) * t; // a turn of the whole bot, pods and all
  }
  /** the fist pump (p 0..1, or -1 for none), like the "success kid" meme: the right (purple) pod, on the side that faces the camera after the spin (the viewer's left,
   * as in the meme), comes forward at chest height, clenched and angled in across the body, gives one short firm pump, holds, then goes back. No arm reaches out; the
   * eyes squint (fistAmount) and the bot leans back a touch. */
  poseFist(p: number, side: number, podY: number): void {
    const B = this.bot, a = fistAmount(p);
    B.podSides.forEach((g, i) => {
      const sx = i ? 1 : -1, k = i === side ? a : 0;
      const q = Math.max(0, Math.min(1, (p - 0.22) / 0.3)), pump = i === side && p >= 0 ? -0.06 * Math.sin(Math.PI * q) : 0;
      // out to the side, in front, at chest height, angled in across the body like the kid's forearm
      g.position.set(sx * (ARM_X - 0.08 * k), 0.04 + k * (0.4 - podY) + pump * k, -0.05 - 0.33 * k);
      g.rotation.set(k * Math.PI * 0.42, 0, sx * 0.5 * k);
    });
    B.body.rotation.set(0.07 * a, 0, 0); // leaning back, pleased with itself
  }

  /** is something between the camera and the bot? Checked along rays to a few points on the bot. */
  ray = new THREE.Raycaster();
  /** ghost (show the outline) only when the bot's head is hidden (eye level and the top of the dome both covered), or
   * when the whole top of a carried crate is (Paul, 2026-12-17): a bot whose eyes show needs no outline */
  botHidden(): boolean {
    const B = this.bot, dir = this.camera.getWorldDirection(new THREE.Vector3());
    const blockers = this.world.children.filter(o => o !== B.root && o !== this.flashes && o !== this.loadShadow && !this.padMeshes.includes(o as never));
    const covered = (p: THREE.Vector3) => { this.ray.set(p.clone().addScaledVector(dir, -60), dir); const hit = this.ray.intersectObjects(blockers, true)[0]; return !!hit && hit.distance < 60 - 0.05; };
    const head = [0.64, 0.78].map(y => B.root.localToWorld(new THREE.Vector3(0, y, 0)));
    if (head.every(covered)) return true;
    if (!this.g.state.held || !B.load.children.length) return false;
    return [[0, 0], [-0.35, -0.35], [0.35, -0.35], [-0.35, 0.35], [0.35, 0.35]].every(([x, z]) => covered(B.load.localToWorld(new THREE.Vector3(x, HU, z))));
  }

  /* ---------- level editor: what's under the pointer, and the hover marker ---------- */
  /** the cell under a point on the canvas. A hit on a stack's side also gives that side (outward, as [dx, dy]) and
   * which block of the stack (layer). With ghosts, a point off the board's floor gives the cell there (to add floor). */
  pick(cx: number, cy: number, ghosts = false): { x: number; y: number; side?: [number, number]; layer?: number } | null {
    const g = this.g, r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2((cx - r.left) / r.width * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(ndc, this.camera);
    const B = this.bot, skip = new Set<THREE.Object3D>([this.flashes, this.loadShadow, this.edMarks]);
    const hits = this.ray.intersectObjects(this.world.children.filter(o => !skip.has(o)), true);
    const cell = (x: number, z: number) => [Math.floor(x + g.w / 2), Math.floor(z + g.h / 2)] as const;
    for (const h of hits) {
      if (!h.face || (h.object as THREE.Mesh).material === B.ghost || (h.object as THREE.Mesh).material === B.ghostEyes) continue;
      let o: THREE.Object3D | null = h.object; while (o && o !== B.root) o = o.parent;
      if (o === B.root) return { x: g.state.x, y: g.state.y };
      const n = h.face.normal.clone().transformDirection(h.object.matrixWorld), p = h.point;
      if (n.dot(this.ray.ray.direction) > 0) n.negate(); // some faces (ramp prisms) have inward normals: use the side the ray met
      if (n.y > 0.5) { const [x, y] = cell(p.x - n.x * 0.01, p.z - n.z * 0.01); if (g.inb(x, y) || ghosts) return { x, y }; continue; }
      if (p.y < 0.01) { if (ghosts) break; continue; } // the board's edge: off it, the floor tool takes the cell on the ground beyond
      const [x, y] = cell(p.x - n.x * 0.01, p.z - n.z * 0.01);
      if (!g.inb(x, y)) continue;
      const side: [number, number] = Math.abs(n.x) > Math.abs(n.z) ? [Math.sign(n.x), 0] : [0, Math.sign(n.z)];
      return { x, y, side, layer: Math.max(0, Math.floor(p.y / HU + 1e-4)) };
    }
    if (!ghosts) return null;
    const q = new THREE.Vector3();
    if (!this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), q)) return null;
    const [x, y] = cell(q.x, q.z);
    return { x, y };
  }
  /** editor marks: the cell under the pointer (with an arrow for the facing, when the tool uses one) and, for the
   * floor tool, faint outlines where floor could be added */
  edMarks = new THREE.Group();
  private hoverMesh: THREE.Mesh | null = null;
  private hover2: THREE.Mesh | null = null;
  /** the carried load's height last frame, and the eased-away part of a sudden step in it */
  private fzLast = 0; private fzOff = 0;
  /** after a win, the extra turn that keeps the bot facing the way its celebration spin ended */
  private winTurn = 0; private winAt = '';
  /** c2: a second cell to mark (a ramp's upper half) */
  setHover(c: { x: number; y: number } | null, dir: number | null, bad = false, c2: { x: number; y: number } | null = null): void {
    if (!this.edMarks.parent) this.scene.add(this.edMarks);
    if (!this.hoverMesh) {
      const t = canvasTex('edHover', (g, z) => {
        g.clearRect(0, 0, z, z); g.strokeStyle = '#fff'; g.lineWidth = z * 0.06; g.strokeRect(z * 0.05, z * 0.05, z * 0.9, z * 0.9);
        g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(0, 0, z, z);
      }, 128);
      const a = canvasTex('edArrow', (g, z) => {
        g.clearRect(0, 0, z, z); g.fillStyle = '#fff'; g.beginPath();
        g.moveTo(z * 0.5, z * 0.18); g.lineTo(z * 0.78, z * 0.5); g.lineTo(z * 0.6, z * 0.5); g.lineTo(z * 0.6, z * 0.8); g.lineTo(z * 0.4, z * 0.8); g.lineTo(z * 0.4, z * 0.5); g.lineTo(z * 0.22, z * 0.5); g.closePath(); g.fill();
      }, 128);
      const mk = (map: THREE.Texture) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, depthTest: false, toneMapped: false, color: LOOK.stripe })); m.rotation.x = -Math.PI / 2; m.renderOrder = 5; m.raycast = () => {}; return m; };
      this.hoverMesh = mk(t); const arrow = mk(a); arrow.name = 'arrow'; arrow.rotation.set(0, 0, 0); arrow.position.y = 0.002; this.hoverMesh.add(arrow);
      this.edMarks.add(this.hoverMesh);
    }
    const m = this.hoverMesh; m.visible = !!c;
    if (!this.hover2) { this.hover2 = new THREE.Mesh(m.geometry, m.material); this.hover2.rotation.copy(m.rotation); this.hover2.renderOrder = 5; this.hover2.raycast = () => {}; this.edMarks.add(this.hover2); }
    const h2 = this.hover2; h2.visible = !!c && !!c2;
    const zOf = (q: { x: number; y: number }) => { const g = this.g, R = g.inb(q.x, q.y) ? g.rampAt(q.x, q.y) : null; return !g.inb(q.x, q.y) ? 0 : R ? R.b + R.part * 0.5 + 0.5 : g.top(q.x, q.y); };
    if (c && c2) h2.position.set(this.wx(c2.x), zOf(c2) * HU + 0.03, this.wz(c2.y));
    if (!c) return;
    const g = this.g, R = g.inb(c.x, c.y) ? g.rampAt(c.x, c.y) : null, z = !g.inb(c.x, c.y) ? 0 : R ? R.b + R.part * 0.5 + 0.5 : g.top(c.x, c.y);
    m.position.set(this.wx(c.x), z * HU + 0.03, this.wz(c.y));
    (m.material as THREE.MeshBasicMaterial).color.set(bad ? LOOK.flash : LOOK.stripe);
    const ar = m.getObjectByName('arrow') as THREE.Mesh; ar.visible = dir !== null; ar.rotation.z = -(dir || 0) * Math.PI / 2;
    (ar.material as THREE.MeshBasicMaterial).color.set(bad ? LOOK.flash : LOOK.stripe);
  }
  private paintMarks: THREE.Mesh[] = [];
  /** the floor tool's drag: the cells it will add (cyan) or remove (red) when let go */
  setPaint(keys: Iterable<string>, add: boolean): void {
    if (!this.edMarks.parent) this.scene.add(this.edMarks);
    for (const m of this.paintMarks) { m.removeFromParent(); m.geometry.dispose(); }
    this.paintMarks = [];
    const mat = new THREE.MeshBasicMaterial({ color: add ? LOOK.stripe : LOOK.flash, transparent: true, opacity: add ? 0.45 : 0.55, depthWrite: false, toneMapped: false });
    for (const k of keys) {
      const [x, y] = k.split(',').map(Number), m = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.92), mat);
      m.rotation.x = -Math.PI / 2; m.position.set(this.wx(x), 0.025, this.wz(y)); m.renderOrder = 4; m.raycast = () => {};
      this.edMarks.add(m); this.paintMarks.push(m);
    }
  }
  private ghostLines: THREE.LineSegments | null = null;
  /** faint outlines on empty cells round the floor (the floor tool adds them), out to margin cells */
  setGhosts(margin: number): void {
    if (!this.edMarks.parent) this.scene.add(this.edMarks);
    if (this.ghostLines) { this.ghostLines.removeFromParent(); this.ghostLines.geometry.dispose(); this.ghostLines = null; }
    if (!margin) return;
    const g = this.g, pts: number[] = [], e = 0.06;
    for (let y = -margin; y < g.h + margin; y++) for (let x = -margin; x < g.w + margin; x++) {
      if (g.inb(x, y)) continue;
      const a = this.wx(x) - 0.5 + e, b = this.wz(y) - 0.5 + e, c = a + 1 - 2 * e, d = b + 1 - 2 * e;
      pts.push(a, 0, b, c, 0, b, c, 0, b, c, 0, d, c, 0, d, a, 0, d, a, 0, d, a, 0, b);
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.ghostLines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: '#2b5960', transparent: true, opacity: 0.45, toneMapped: false }));
    this.ghostLines.raycast = () => {};
    this.edMarks.add(this.ghostLines);
  }

  /** draw one frame now (for screenshots with the loop stopped) */
  renderOnce(t = performance.now()): void { this.frame(t); }
  stop(): void { this.renderer.setAnimationLoop(null); }
}
