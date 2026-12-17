// Test page: the new game core and 3D view with keyboard and on-screen controls, a level picker and a HUD.
// The real screens (title, level select, tutorial), sound, gamepad and PWA come next, once the spec is agreed.
import { Game, type Action } from './core/rules.ts';
import { View, type Ease } from './render/view.ts';
import { LOOK, usePalette } from './render/look.ts';
import type { Level } from './core/format.ts';

/** an element the page is known to have */
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const LEVELS = Array.isArray(window.LEVELS) ? window.LEVELS : [];
const view = new View($('stage'), { quality: 'high' });
type Input = Action | 'undo';
let game: Game, idx = 0, busy = false, queued: Input | null = null, hold: Input | null = null, won = false;

/** a level from outside the list being played (see playLevel), or null */
let testLevel: Level | null = null;
function start(i: number): void {
  testLevel = null;
  idx = (i + LEVELS.length) % LEVELS.length;
  game = new Game(LEVELS[idx]);
  view.load(game);
  won = false; queued = null; busy = false;
  document.querySelectorAll('#lvls button').forEach((b, j) => b.setAttribute('aria-pressed', String(j === idx)));
  $('lift').style.visibility = game.noLift ? 'hidden' : '';
  $('tip').textContent = LEVELS[idx].tip || '';
  hud();
}
function hud(): void {
  $('hl').textContent = testLevel ? 'Test' : 'Level ' + (idx + 1);
  $('hp').textContent = game.padsFilled() + '/' + game.pads.size;
  $('mv').textContent = String(game.state.moves);
  $('best').textContent = !testLevel && LEVELS[idx].best ? 'best ' + LEVELS[idx].best : '';
  $('win').hidden = !won;
  $<HTMLButtonElement>('undo').disabled = won || !game.history.length;
  $('grab').firstElementChild!.textContent = game.state.held ? 'Put down' : 'Pick up';
  $('lift').firstElementChild!.textContent = game.state.fork ? 'Lower' : 'Raise';
}

/** one player action. Actions pressed during an animation wait their turn (one at a time). */
/** one player action */
async function act(a: Input): Promise<void> {
  if (won) return; // level complete: no more moves, and no undo either
  if (busy) { if (a !== hold) queued = a; return; } // a held move goes next anyway
  if (a === 'undo') {
    if (!game.undo()) return;
    won = false; hud();
    busy = true;
    try { await view.jump(); } finally { busy = false; }
    return next();
  }
  const r = game.do(a);
  if (!r.ok) { // blocked: stop driving until the key is pressed again (as in the prototype)
    view.refuse(a, r);
    if (hold === a) hold = null;
    return next();
  }
  hud();
  busy = true;
  let ease: Ease = 'inout';
  if (hold === a) { ease = holdEase; holdEase = 'lin'; }
  try { await view.play(a, r, { ease }); } finally { busy = false; }
  if (game.won) { won = true; recordWin(); view.celebrate(); hud(); return; }
  next();
}
function next(): Promise<void> | void {
  if (queued) { const a = queued; queued = null; return act(a); }
  if (hold) act(hold); // a held drive or turn carries on
}

/* ---------- keys ---------- */
const KEYS: Record<string, Input> = { arrowup: 'fwd', w: 'fwd', arrowdown: 'back', s: 'back', arrowleft: 'left', a: 'left', arrowright: 'right', d: 'right', ' ': 'grab', r: 'lift', f: 'lift', z: 'undo', backspace: 'undo' };
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 'q' || k === 'e') { if (!e.repeat) camDown(k === 'e' ? 1 : -1); e.preventDefault(); return; }
  if (k === 'enter' && won) { start(idx + 1); return; }
  const a = KEYS[k];
  if (!a) return;
  e.preventDefault();
  if (e.repeat) return;
  press(a);
});
addEventListener('keyup', e => { const k = e.key.toLowerCase(); if (k === 'q' || k === 'e') camUp(); const a = KEYS[k]; if (a) release(a); });
addEventListener('blur', () => { release(hold); camUp(); });

/* ---------- view turning: a tap steps 90 degrees, holding turns the view smoothly until let go ---------- */
let camHold: { dir: number; t0: number; last: number; spinning: boolean } | null = null;
function camDown(dir: number): void {
  if (camHold) return;
  const now = performance.now();
  camHold = { dir, t0: now, last: now, spinning: false };
  requestAnimationFrame(camTick);
}
function camTick(): void {
  if (!camHold) return;
  const now = performance.now();
  if (!camHold.spinning && now - camHold.t0 > 250) { camHold.spinning = true; camHold.last = now; }
  if (camHold.spinning) { view.setYaw(view.yawTo + camHold.dir * 100 * (now - camHold.last) / 1000); camHold.last = now; } // 100 degrees a second
  requestAnimationFrame(camTick);
}
function camUp(): void {
  if (!camHold) return;
  if (!camHold.spinning) view.snapView(camHold.dir);
  camHold = null;
}

/** drives and turns run on while held: speed up into the first, cruise through the next, ease to a stop on release */
const HOLDABLE: Input[] = ['fwd', 'back', 'left', 'right'];
/** how the held move's next step moves: speeding up from rest (in), then cruising (lin) */
let holdEase: Ease = 'in';
function press(a: Input): void {
  if (HOLDABLE.includes(a)) { hold = a; holdEase = 'in'; }
  act(a);
}
function release(a: Input | null): void {
  if (!a || a !== hold) return;
  hold = null;
  view.easeOut();
}

/* ---------- on-screen buttons ---------- */
document.querySelectorAll<HTMLElement>('[data-a]').forEach(b => {
  const a = b.dataset.a as Input | 'camL' | 'camR';
  b.addEventListener('pointerdown', e => {
    e.preventDefault(); e.stopPropagation(); // the view buttons sit on the board: a press there isn't a drag
    if (a === 'camL' || a === 'camR') { camDown(a === 'camR' ? 1 : -1); return; }
    press(a);
  });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => { if (a === 'camL' || a === 'camR') camUp(); else release(a); });
});
let resetT: ReturnType<typeof setTimeout> | undefined;
$('reset').addEventListener('pointerdown', () => { $('reset').classList.add('on'); resetT = setTimeout(() => { $('reset').classList.remove('on'); if (testLevel) playLevel(testLevel); else start(idx); }, 1200); });
for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) $('reset').addEventListener(ev, () => { clearTimeout(resetT); $('reset').classList.remove('on'); });
$('nextBtn').onclick = () => start(idx + 1);

/* ---------- drag the board to turn the view ---------- */
let drag: { x: number; yaw: number; moved: boolean } | null = null;
const stage = $('stage');
stage.addEventListener('pointerdown', e => { if (e.button === 0 && !(e.target as Element).closest('button')) { /* buttons on the board keep their clicks */ drag = { x: e.clientX, yaw: view.yawTo, moved: false }; stage.setPointerCapture(e.pointerId); } });
stage.addEventListener('pointermove', e => {
  if (!drag) return;
  if (!drag.moved && Math.abs(e.clientX - drag.x) > 6) drag.moved = true;
  if (drag.moved) view.setYaw(drag.yaw - (e.clientX - drag.x) * 0.4, true);
});
for (const ev of ['pointerup', 'pointercancel']) stage.addEventListener(ev, () => { drag = null; });

/* ---------- level picker ---------- */
/* ---------- progress: each completed level keeps the player's best move count, by level id (as in the prototype) ---------- */
const PKEY = 'lifterbot.progress.v2';
let prog: Record<string, number> = {};
try { prog = JSON.parse(localStorage.getItem(PKEY) || '{}') || {}; } catch { /* no saved progress */ }
function recordWin(): void {
  const id = !testLevel && LEVELS[idx].id, moves = game.state.moves;
  if (!id || (prog[id] && prog[id] <= moves)) return;
  prog[id] = moves;
  try { localStorage.setItem(PKEY, JSON.stringify(prog)); } catch { /* storage full or blocked */ }
  showLevels();
}
/** the level buttons: a completed level gets a tick and a green background */
function showLevels(): void {
  $('lvls').querySelectorAll('button').forEach((b, i) => {
    const pb = prog[LEVELS[i].id || ''];
    b.textContent = String(i + 1) + (pb ? ' ✓' : '');
    b.classList.toggle('won', !!pb);
    b.title = pb ? `Done, your best ${pb} moves` : '';
  });
}
$('lvls').innerHTML = LEVELS.map((_, i) => `<button aria-pressed="false">${i + 1}</button>`).join('');
$('lvls').querySelectorAll('button').forEach((b, i) => { b.onclick = () => start(i); });
showLevels();

const et = $<HTMLSelectElement>('eyeTex'); // temporary: comparing eye textures
et.onchange = () => { LOOK.eyeTex = et.value as typeof LOOK.eyeTex; view.load(game, true); };
usePalette('d'); // crate colours: Paul chose palette D (2026-12-15)
/** play a level that isn't in the list (for tests and screenshots) */
function playLevel(L: Level): void {
  testLevel = L;
  game = new Game(L); view.load(game); won = false; queued = null; busy = false;
  document.querySelectorAll('#lvls button').forEach(b => b.setAttribute('aria-pressed', 'false'));
  $('tip').textContent = L.tip || '';
  $('lift').style.visibility = game.noLift ? 'hidden' : '';
  hud();
}
window.__lb = { view, get game() { return game; }, start, act, playLevel, usePalette, LOOK };
start(Math.max(0, +(new URLSearchParams(location.search).get('level') || 1) - 1));
