// Test page: the new game core and 3D view with keyboard and on-screen controls, a level picker and a HUD.
// The real screens (title, level select, tutorial), sound, gamepad and PWA come next, once the spec is agreed.
import { Game, ACODE, parseSolution, type Action } from './core/rules.ts';
import { View, type Ease, type Dance } from './render/view.ts';
import { LOOK, usePalette } from './render/look.ts';
import { toV1, toV2, type Level, type LevelV1 } from './core/format.ts';
import { encodeLevel, decodeLevel, codeFrom, encodeSolution, decodeSolution, solutionFrom } from './share.ts';
import { applyTool, paintFloor, target, DIRTOOLS, DX, DY, MAXSIZE, N, type Tool, type Hit } from './editor.ts';

/** an element the page is known to have */
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const LEVELS = Array.isArray(window.LEVELS) ? window.LEVELS : [];
const view = new View($('stage'), { quality: 'high' });
type Input = Action | 'undo';
/** a solution from a link (&s=…), and whether Watch solution is playing it (the controls are off meanwhile) */
let sharedSol: string | null = null, replaying = false, replayRun = 0;
function setReplaying(on: boolean): void { replaying = on; document.body.classList.toggle('replaying', on); }
let game: Game, idx = 0, busy = false, queued: Input | null = null, hold: Input | null = null, won = false;

/** a level from outside the list being played (see playLevel), or null */
let testLevel: Level | null = null;
function start(i: number): void {
  setMode('play');
  testLevel = null;
  idx = (i + LEVELS.length) % LEVELS.length;
  const mod = modOf(idx);
  game = new Game(mod ? toV2(mod) : LEVELS[idx]);
  view.load(game);
  won = false; queued = null; busy = false;
  document.querySelectorAll('#lvls button').forEach((b, j) => b.setAttribute('aria-pressed', String(j === idx)));
  $('lift').style.visibility = game.noLift ? 'hidden' : '';
  $('tip').textContent = game.level.tip || ''; $('tip').classList.remove('bad');
  hud();
}
/* ---------- editing the game's own levels (a hidden switch: hold the title for 2 seconds) ----------
 * an edited level is kept in this browser by level id, apart from My level, and is played in place of the original
 * until reverted. Its wins don't count towards progress. */
const EKEY = 'lifterbot.editlevels', MKEY = 'lifterbot.mods.v1';
let editSet = false, mods: Record<string, LevelV1> = {};
try { editSet = localStorage.getItem(EKEY) === '1'; mods = JSON.parse(localStorage.getItem(MKEY) || '{}') || {}; } catch { /* nothing saved */ }
function modOf(i: number): LevelV1 | null { const id = LEVELS[i]?.id; return (id && mods[id]) || null; }
function saveMods(): void { try { localStorage.setItem(MKEY, JSON.stringify(mods)); } catch { /* storage full or blocked */ } }
{
  const h = document.querySelector('header h1') as HTMLElement; let t: ReturnType<typeof setTimeout> | undefined;
  Object.assign(h.style, { userSelect: 'none', webkitUserSelect: 'none', touchAction: 'none', transition: 'opacity .3s' });
  const up = () => { clearTimeout(t); h.style.opacity = ''; };
  h.addEventListener('pointerdown', e => {
    e.preventDefault(); clearTimeout(t); h.style.opacity = '.5';
    t = setTimeout(() => {
      h.style.opacity = ''; editSet = !editSet;
      try { localStorage.setItem(EKEY, editSet ? '1' : '0'); } catch { /* blocked */ }
      applyOrder(); say(editSet ? 'Dev mode on: Edit level opens a copy of this level, level buttons can be dragged to reorder.' : 'Dev mode off.');
    }, 2000);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) h.addEventListener(ev, up);
  h.addEventListener('contextmenu', e => e.preventDefault());
}
function hud(): void {
  savePlay();
  const setLvl = mode === 'play' && !testLevel, edited = setLvl && !!modOf(idx);
  document.body.classList.toggle('setlvl', setLvl && editSet);
  document.body.classList.toggle('mod', edited && editSet);
  $('hl').textContent = mode === 'mine' ? 'My level' : mode === 'shared' ? (sharedN ? 'Edit of level ' + sharedN : 'Shared level') : testLevel ? 'Test' : 'Level ' + (idx + 1) + (edited ? ' (edited)' : '');
  $('nextBtn').textContent = mode === 'mine' ? 'Back to editor' : mode === 'shared' ? 'Edit a copy' : 'Next level';
  $('hp').textContent = game.padsFilled() + '/' + game.pads.size;
  $('mv').textContent = String(game.state.moves);
  // the level's known fewest moves, and the player's own best (kept per level id, see recordWin)
  const yours = setLvl && !edited ? prog[LEVELS[idx].id || ''] : 0, doable = setLvl && !edited && LEVELS[idx].best;
  $('best').textContent = [doable ? 'doable in ' + doable : '', yours ? 'your best ' + yours : ''].filter(Boolean).join(' · ');
  $('win').hidden = !won;
  const beatBest = !!doable && won && game.state.moves < doable; // anyone who beats the known best can send it in (Paul 2026-12-23)
  $('solLink').style.display = $('solCopy').style.display = mode === 'mine' || edited || beatBest || document.body.classList.contains('dev') ? '' : 'none'; // not for the game's own or shared levels, except in dev mode (Paul sends his solutions)
  $<HTMLButtonElement>('undo').disabled = won || !game.history.length;
  $('grab').firstElementChild!.textContent = game.state.held ? 'Put down' : 'Pick up';
  $('lift').firstElementChild!.textContent = game.state.fork ? 'Lower' : 'Raise';
}

/** one player action. Actions pressed during an animation wait their turn (one at a time). */
/** one player action */
async function act(a: Input, auto = false, autoEase?: Ease): Promise<void> {
  if (replaying && !auto) return; // the controls are off while a solution plays
  if (won) return; // level complete: no more moves, and no undo either
  if (busy) { if (a !== hold) queued = a; return; } // a held move goes next anyway
  if (a === 'undo') {
    const lastAct = game.actions[game.actions.length - 1], after = game.state;
    if (!game.undo()) return;
    won = false; hud();
    busy = true;
    try {
      // undoing a rugged box dropped from a height plays the drop backwards
      const S = game.state, c = S.held, fx = S.x + DX[S.d], fy = S.y + DY[S.d];
      const layer = c && c.rg && lastAct === 'grab' && !after.held ? after.g[fy]?.[fx]?.findIndex(t => typeof t === 'object' && t.id === c.id) ?? -1 : -1;
      if (!(c && layer >= 0 && after.fork === S.fork && await view.undoDrop(c, fx, fy, layer))) await view.jump();
    } finally { busy = false; }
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
  let ease: Ease = autoEase || 'inout';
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
const KEYS: Record<string, Input> = { arrowup: 'fwd', w: 'fwd', arrowdown: 'back', s: 'back', arrowleft: 'left', a: 'left', arrowright: 'right', d: 'right', j: 'grab', enter: 'grab', k: 'lift', shift: 'lift', z: 'undo', backspace: 'undo' };
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if ((e.target as Element).closest?.('input,textarea')) return;
  if (mode === 'edit') { edKey(e, k); return; }
  if (k === 'q' || k === 'e' || k === 'h' || k === 'l') { if (!e.repeat) camDown(k === 'e' || k === 'l' ? 1 : -1); e.preventDefault(); return; }
  if (k === 'enter' && won) { e.preventDefault(); $('nextBtn').click(); return; }
  // Enter picks up / puts down (below); preventDefault stops it also pressing whichever button has focus
  const a = KEYS[k];
  if (!a) return;
  e.preventDefault();
  if (e.repeat) return;
  press(a);
});
addEventListener('keyup', e => { const k = e.key.toLowerCase(); if (k === 'q' || k === 'e' || k === 'h' || k === 'l') camUp(); const a = KEYS[k]; if (a) release(a); });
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
  if (replaying) return;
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
$('reset').addEventListener('pointerdown', () => { $('reset').classList.add('on'); resetT = setTimeout(() => { $('reset').classList.remove('on'); if (mode === 'mine') playMine(); else if (mode === 'shared' && shared) playShared(shared); else if (testLevel) playLevel(testLevel); else start(idx); }, 1200); });
for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) $('reset').addEventListener(ev, () => { clearTimeout(resetT); $('reset').classList.remove('on'); });
$('nextBtn').onclick = () => { if (mode === 'mine') openEditor(); else if (mode === 'shared') $('copyShared').click(); else start(idx + 1); };

/* ---------- drag the board to turn the view ---------- */
/* each swipe locks to one direction once it has moved a few pixels: mostly sideways turns the board (and the page
 * doesn't scroll), mostly up or down scrolls the page (and the board doesn't turn) */
let drag: { x: number; y: number; yaw: number; lock: '' | 'h' | 'v' } | null = null;
const stage = $('stage');
function dragLock(cx: number, cy: number): void {
  if (!drag || drag.lock) return;
  const dx = cx - drag.x, dy = cy - drag.y;
  if (Math.hypot(dx, dy) >= 5) drag.lock = Math.abs(dx) > Math.abs(dy) ? 'h' : 'v';
}
stage.addEventListener('pointerdown', e => { if (e.button === 0 && !(e.target as Element).closest('button')) { /* buttons on the board keep their clicks */ drag = { x: e.clientX, y: e.clientY, yaw: view.yawTo, lock: '' }; stage.setPointerCapture(e.pointerId); } });
stage.addEventListener('pointermove', e => {
  if (!drag || paint) return;
  dragLock(e.clientX, e.clientY);
  if (drag.lock === 'h') view.setYaw(drag.yaw - (e.clientX - drag.x) * 0.4, true);
});
/* a sideways swipe keeps the page still (touchmove must not be passive for that) */
stage.addEventListener('touchmove', e => {
  if (!drag || paint || e.touches.length !== 1) return;
  dragLock(e.touches[0].clientX, e.touches[0].clientY);
  if (drag.lock === 'h' && e.cancelable) e.preventDefault();
}, { passive: false });
for (const ev of ['pointerup', 'pointercancel']) stage.addEventListener(ev, () => { drag = null; });

/* ---------- the level being played and its moves so far, kept so a reload carries on where you were (as the prototype did) ---------- */
const PLAYKEY = 'lifterbot.play.v1';
let restoring = false;
function savePlay(): void {
  if (restoring || replaying || !game || (mode !== 'play' && mode !== 'mine') || (mode === 'play' && testLevel)) return;
  const P = { m: mode, id: mode === 'play' ? LEVELS[idx].id : null, lv: JSON.stringify(game.level), a: won ? '' : game.actions.map(a => ACODE[a]).join(''), yaw: Math.round(view.yawTo) };
  try { localStorage.setItem(PLAYKEY, JSON.stringify(P)); } catch { /* storage full or blocked */ }
}
addEventListener('pagehide', () => savePlay()); // keeps the view angle too
/** back to the saved level and moves; false if there's nothing to restore */
function restorePlay(): boolean {
  let P: { m: string; id: string | null; lv: string; a: string; yaw: number } | null = null;
  try { P = JSON.parse(localStorage.getItem(PLAYKEY) || 'null'); } catch { /* nothing saved */ }
  if (!P) return false;
  restoring = true;
  try {
    if (P.m === 'mine') playMine();
    else { const i = LEVELS.findIndex(L => L.id === P!.id); if (i < 0) return false; start(i); }
    // the moves only if the level is still the one they were played on
    if (P.a && JSON.stringify(game.level) === P.lv) {
      for (const a of parseSolution(P.a)) if (!game.do(a).ok) break;
      if (game.won) { if (P.m === 'mine') playMine(); else start(idx); } else view.load(game, true);
    }
    if (typeof P.yaw === 'number') view.setYaw(P.yaw, true);
  } finally { restoring = false; }
  hud();
  return true;
}

/* ---------- level picker ---------- */
/* ---------- progress: each completed level keeps the player's best move count, by level id (as in the prototype) ---------- */
const PKEY = 'lifterbot.progress.v2';
let prog: Record<string, number> = {};
try { prog = JSON.parse(localStorage.getItem(PKEY) || '{}') || {}; } catch { /* no saved progress */ }
function recordWin(): void {
  const id = mode === 'play' && !testLevel && !modOf(idx) && LEVELS[idx].id, moves = game.state.moves;
  if (!id || (prog[id] && prog[id] <= moves)) return;
  prog[id] = moves;
  try { localStorage.setItem(PKEY, JSON.stringify(prog)); } catch { /* storage full or blocked */ }
  showLevels(); hud();
}
/** the level buttons: a completed level gets a tick and a green background */
function showLevels(): void {
  $('lvls').querySelectorAll('button').forEach((b, i) => {
    const pb = prog[LEVELS[i].id || ''];
    b.textContent = String(i + 1) + (pb ? ' ✓' : '');
    b.classList.toggle('won', !!pb);
    b.classList.toggle('mod', !!mods[LEVELS[i].id || '']);
    b.title = pb ? `Done, your best ${pb} moves` : '';
  });
}
/* hold the Levels heading for 2 seconds to clear completed levels (and their best scores) in this browser */
{
  const h = $('lvlH'); let t: ReturnType<typeof setTimeout> | undefined;
  Object.assign(h.style, { userSelect: 'none', webkitUserSelect: 'none', touchAction: 'none', transition: 'opacity .3s' });
  const up = () => { clearTimeout(t); h.style.opacity = ''; };
  h.addEventListener('pointerdown', e => {
    e.preventDefault(); clearTimeout(t); h.style.opacity = '.5';
    t = setTimeout(() => { h.style.opacity = ''; prog = {}; try { localStorage.setItem(PKEY, '{}'); } catch { /* blocked */ } showLevels(); say('Completed levels reset.'); }, 2000);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) h.addEventListener(ev, up);
  h.addEventListener('contextmenu', e => e.preventDefault());
}
/* ---------- level order: with level editing on, the level buttons can be dragged into a new order (kept in this browser
 * by level id). LEVELS is put in that order, so level numbers follow it; ORIG keeps the game's own order. ---------- */
const ORIG = LEVELS.slice(), OKEY = 'lifterbot.order.v1';
let order: string[] = [];
try { order = JSON.parse(localStorage.getItem(OKEY) || '[]') || []; } catch { /* nothing saved */ }
/** the game's own number of level i (links say which level an edit replaces by it) */
function repoNum(i: number): number { return ORIG.indexOf(LEVELS[i]) + 1; }
const reordered = () => LEVELS.some((L, i) => L !== ORIG[i]);
/** put LEVELS in the saved order (when level editing is on) or the game's own, keeping the current level selected */
function applyOrder(init = false): void {
  const cur = LEVELS[idx], ed = !init && edIdx >= 0 ? LEVELS[edIdx] : null;
  const rank = new Map((editSet ? order : []).map((id, i) => [id, i]));
  const sorted = ORIG.slice().sort((a, b) => (rank.get(a.id || '') ?? 1e4 + ORIG.indexOf(a)) - (rank.get(b.id || '') ?? 1e4 + ORIG.indexOf(b)));
  LEVELS.splice(0, LEVELS.length, ...sorted);
  idx = Math.max(0, LEVELS.indexOf(cur)); if (ed) edIdx = LEVELS.indexOf(ed);
  buildLevelButtons(); if (!init) hud();
}
function buildLevelButtons(): void {
  const box = $('lvls');
  box.innerHTML = LEVELS.map((_, i) => `<button aria-pressed="false" data-i="${i}"></button>`).join('');
  box.classList.toggle('drag', editSet);
  document.body.classList.toggle('dev', editSet); // dev mode: hold the title 2s (edit and reorder set levels, test buttons)
  box.querySelectorAll('button').forEach((b, i) => {
    b.onclick = () => { if (!dragged) start(i); };
    b.setAttribute('aria-pressed', String(mode === 'play' && !testLevel && i === idx));
  });
  showLevels();
  $('orderRow').hidden = !(editSet && reordered());
}
/* drag a level button (pointer events). A mouse drags as soon as it moves; a finger must hold the button still for
 * HOLD_MS first, so a swipe over the buttons still scrolls the page. The button moves live among the others. */
let dragged = false;
{
  const box = $('lvls'), HOLD_MS = 400;
  let drag: HTMLElement | null = null, sx = 0, sy = 0, moving = false, touch = false, armed = false;
  let holdT: ReturnType<typeof setTimeout> | undefined;
  const begin = (id: number) => { moving = true; drag!.classList.add('dragging'); try { box.setPointerCapture(id); } catch { /* pointer gone */ } navigator.vibrate?.(15); };
  box.addEventListener('pointerdown', e => {
    const b = (e.target as HTMLElement).closest('button');
    if (!editSet || !b) return;
    drag = b; sx = e.clientX; sy = e.clientY; moving = false; dragged = false; touch = e.pointerType !== 'mouse'; armed = !touch;
    clearTimeout(holdT);
    if (touch) holdT = setTimeout(() => { if (drag) { armed = true; begin(e.pointerId); } }, HOLD_MS);
  });
  /* once a finger drag has started, stop the page scrolling under it */
  box.addEventListener('touchmove', e => { if (moving) e.preventDefault(); }, { passive: false });
  box.addEventListener('contextmenu', e => { if (editSet) e.preventDefault(); });
  box.addEventListener('pointermove', e => {
    if (!drag) return;
    if (!moving) {
      if (Math.hypot(e.clientX - sx, e.clientY - sy) < 8) return;
      if (!armed) { clearTimeout(holdT); drag = null; return; } // a finger moved before the hold: it's a scroll
      begin(e.pointerId);
    }
    const over = [...box.querySelectorAll('button')].find(o => { const r = o.getBoundingClientRect(); return e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom; });
    if (!over || over === drag) return;
    const all = [...box.children];
    box.insertBefore(drag, all.indexOf(over) > all.indexOf(drag) ? over.nextSibling : over);
  });
  const end = () => {
    clearTimeout(holdT);
    if (!drag) return;
    const was = moving, d = drag; drag = null; moving = false; d.classList.remove('dragging');
    if (!was) return;
    dragged = true; setTimeout(() => { dragged = false; }, 0);
    const now = [...box.querySelectorAll('button')].map(b => LEVELS[+(b.dataset.i || 0)]);
    if (now.every((L, i) => L === LEVELS[i])) return;
    order = now.map(L => L.id || '');
    try { localStorage.setItem(OKEY, JSON.stringify(order)); } catch { /* blocked */ }
    applyOrder();
    say(reordered() ? 'Level order changed. Copy level order puts it on the clipboard.' : 'Levels are back in the game\'s order.');
  };
  box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
}
/* dev mode only (Paul 2026-12-21): replays the bot's win spin and fist pump */
document.querySelectorAll<HTMLElement>('[data-dance]').forEach(b => { b.onclick = () => view.cheer(undefined, b.dataset.dance as Dance); });
$('copyOrder').onclick = async () => {
  const text = 'Level order: ' + LEVELS.map((L, i) => `${i + 1}=${L.id}(was ${repoNum(i)})`).join(' ');
  try { await navigator.clipboard.writeText(text); say('Level order copied.'); } catch { say(text); }
};
$('resetOrder').onclick = () => {
  order = []; try { localStorage.removeItem(OKEY); } catch { /* blocked */ }
  applyOrder(); say('Levels are back in the game\'s order.');
};

usePalette('d'); // crate colours: Paul chose palette D (2026-12-15)
/** play a level that isn't in the list (for tests and screenshots) */
function playLevel(L: Level): void {
  setMode('play');
  testLevel = L;
  game = new Game(L); view.load(game); won = false; queued = null; busy = false;
  document.querySelectorAll('#lvls button').forEach(b => b.setAttribute('aria-pressed', 'false'));
  $('tip').textContent = L.tip || '';
  $('lift').style.visibility = game.noLift ? 'hidden' : '';
  hud();
}

/* ---------- level editor and "My level" (saved in this browser, in the v1 format the prototype used) ---------- */
type Mode = 'play' | 'edit' | 'mine' | 'shared';
let mode: Mode = 'play';
const LSKEY = 'lifterbot.level.v1';
/** the editor starts from an empty 5×5 board with the bot in the middle */
const BLANK = (): LevelV1 => ({ v: 1, w: 5, h: 5, bot: [2, 2, 0], cells: {}, ramps: [], pads: [] });
/** My level is only kept (and its button shown) once it has been edited: a blank board, or the old default copy of
 * level 1, with or without the view turned, doesn't count */
function unedited(L: LevelV1): boolean {
  const c = canon({ ...L, yaw: 45 });
  return c === canon({ ...BLANK(), yaw: 45 }) || (LEVELS.length > 0 && c === canon({ ...original(0), yaw: 45 }));
}
function loadMine(): LevelV1 {
  try { const L = JSON.parse(localStorage.getItem(LSKEY) || 'null'); if (L && !unedited(L)) return L; } catch { /* nothing saved */ }
  return BLANK();
}
function showMineBtn(): void {
  const has = !unedited(mine) || mode === 'mine';
  $('mineBtn').style.display = has ? '' : 'none'; $('edBtn').style.gridColumn = has ? '' : '1 / -1';
}
let mine: LevelV1;
mine = loadMine();
let tool: Tool = 'wall', edDir = 0, edHist: string[] = [];
/** the game level being edited (its index), or -1 for My level */
let edIdx = -1;
/** edit My level again (the game level being edited, if any, is already saved) */
function toMine(): void {
  if (edIdx < 0) return;
  edIdx = -1; edHist = [];
  mine = loadMine();
}
function setMode(m: Mode): void {
  mode = m;
  setReplaying(false); watchLabel(false);
  document.body.classList.toggle('editing', m === 'edit');
  view.noBlink = m === 'edit';
  document.body.classList.toggle('mine', m === 'mine');
  document.body.classList.toggle('shared', m === 'shared');
  paintable();
  $('edBtn').setAttribute('aria-pressed', String(m === 'edit'));
  $('mineBtn').setAttribute('aria-pressed', String(m === 'mine'));
  if (m !== 'edit') { view.setHover(null, null); view.setGhosts(0); view.setPaint([], true); say(''); }
  if (m !== 'play') document.querySelectorAll('#lvls button').forEach(b => b.setAttribute('aria-pressed', 'false'));
  if (m !== 'play') { document.body.classList.remove('setlvl', 'mod'); }
}
/** a message under the board (the editor's notes and errors) */
let sayT: ReturnType<typeof setTimeout> | undefined;
function say(msg: string, bad = false): void {
  const t = $('tip'); t.textContent = msg; t.classList.toggle('bad', bad);
  clearTimeout(sayT); if (msg && mode === 'edit') sayT = setTimeout(() => { if (t.textContent === msg) t.textContent = ''; }, 4000);
}
function saveMine(): void {
  if (mode === 'edit') mine.yaw = ((Math.round(view.yawTo) % 360) + 360) % 360;
  if (edIdx >= 0) { // kept only while it differs from the original
    const id = LEVELS[edIdx].id!, same = canon(mine) === canon(original(edIdx));
    if (same) delete mods[id]; else mods[id] = JSON.parse(JSON.stringify(mine));
    saveMods(); showLevels();
  }
  else try { if (unedited(mine)) localStorage.removeItem(LSKEY); else localStorage.setItem(LSKEY, JSON.stringify(mine)); } catch { /* storage full or blocked */ }
  if (edIdx < 0) showMineBtn();
  $<HTMLInputElement>('shareUrl').value = shareLink(mine, edIdx >= 0 ? repoNum(edIdx) : undefined);
}
/** show the level being edited (after every change) */
function showMine(keepView = true): boolean {
  let g: Game;
  try { g = new Game(toV2(mine)); } catch (e) { say(String((e as Error).message || e), true); return false; }
  game = g; view.load(game, keepView); won = false; queued = null; busy = false;
  view.setGhosts(tool === 'floor' ? 4 : 0);
  $<HTMLInputElement>('liftOpt').checked = !mine.noLift;
  $<HTMLInputElement>('tipIn').value = mine.tip || '';
  return true;
}
function openEditor(): void { toMine(); enterEditor(); }
/** edit a copy of game level i (its edited version if there is one) */
function editLevel(i: number): void {
  if (edIdx !== i) {
    edIdx = i; edHist = [];
    mine = JSON.parse(JSON.stringify(modOf(i) || original(i)));
  }
  enterEditor();
  say('Editing level ' + (i + 1) + '. Your changes are kept in this browser, apart from My level.');
}
/** a level as text that's the same for the same level, whatever order its fields and cells were written in */
function canon(L: LevelV1): string {
  const sort = (v: unknown): unknown => Array.isArray(v) ? v.map(sort) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sort((v as Record<string, unknown>)[k])])) : v;
  const V = toV2({ ...L, yaw: L.yaw ?? 45 }) as unknown as Record<string, unknown>;
  for (const k of Object.keys(V)) if (V[k] == null || V[k] === false || V[k] === '') delete V[k];
  const cells = V.cells as Record<string, string[]>; for (const k of Object.keys(cells)) if (!cells[k].length) delete cells[k];
  return JSON.stringify(sort(V));
}
/** game level i as the editor holds it (v1, without its id, best and solution) */
function original(i: number): LevelV1 { const { id, best, solution, ...L } = toV1(LEVELS[i]); void id; void best; void solution; return L; }
function enterEditor(): void {
  setMode('edit');
  testLevel = null;
  if (!showMine(false)) { mine = BLANK(); showMine(false); }
  if (mine.yaw != null) view.setYaw(mine.yaw, true);
  saveMine(); setTool(tool); setDir(edDir);
  if (edIdx < 0) say('Pick a tool and click the board.');
}
function playMine(): void {
  setMode('mine');
  const L = toV2(mine);
  testLevel = L;
  game = new Game(L); view.load(game); won = false; queued = null; busy = false;
  if (mine.yaw != null) view.setYaw(mine.yaw, true);
  $('tip').textContent = L.tip || ''; $('tip').classList.remove('bad');
  $('lift').style.visibility = game.noLift ? 'hidden' : '';
  hud();
}
function setTool(t: Tool): void {
  tool = t;
  document.querySelectorAll<HTMLElement>('[data-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tool === t)));
  if (mode === 'edit') view.setGhosts(t === 'floor' ? 4 : 0);
  paintable();
}
/** with the Floor tool, a finger drag on the board paints instead of scrolling the page */
function paintable(): void { $('stage').classList.toggle('paint', mode === 'edit' && tool === 'floor'); }
/** the facing for tools that have one: R or the mouse wheel turns it, and clicking a placed piece turns that piece */
function setDir(d: number): void { edDir = (d + 4) % 4; if (mode === 'edit' && lastHover.c) showHover(); }
/** make a change to the level, keeping the old one for undo; f returns an error to refuse it (the level is put back) */
function change(f: () => string | void | null | undefined, cell?: [number, number]): void {
  const before = JSON.stringify(mine), err = f();
  if (err || !showMine()) {
    mine = JSON.parse(before); showMine();
    if (err) { say(err, true); if (cell) view.flash(cell[0], cell[1]); }
    return;
  }
  edHist.push(before); if (edHist.length > 200) edHist.shift();
  saveMine();
}
function edKey(e: KeyboardEvent, k: string): void {
  if (k === 'r') { setDir(edDir + 1); e.preventDefault(); }
  else if (k === 'z') { $('edUndo').click(); e.preventDefault(); }
  else if ((k === 'q' || k === 'e' || k === 'h' || k === 'l') && !e.repeat) { camDown(k === 'e' || k === 'l' ? 1 : -1); e.preventDefault(); }
}
document.querySelectorAll<HTMLElement>('[data-tool]').forEach(b => { b.onclick = () => setTool(b.dataset.tool as Tool); });
$('edUndo').onclick = () => {
  const L = edHist.pop();
  if (!L) { say('Nothing to undo', true); return; }
  mine = JSON.parse(L); showMine(); saveMine(); say('Undone.');
};
$('edBtn').onclick = () => openEditor();
$('mineBtn').onclick = () => { if (mode === 'edit') saveMine(); toMine(); playMine(); };
$('testBtn').onclick = () => { saveMine(); if (edIdx >= 0) start(edIdx); else playMine(); };
$('backEd').onclick = () => openEditor();
$('editLvl').onclick = () => editLevel(idx);
let revertArm = 0;
$('revertLvl').onclick = () => {
  if (performance.now() - revertArm > 3000) {
    revertArm = performance.now(); const msg = 'Tap Revert again to go back to the original level.'; say(msg);
    setTimeout(() => { const t = $('tip'); if (t.textContent === msg) t.textContent = game.level.tip || ''; }, 3000);
    return;
  }
  revertArm = 0;
  delete mods[LEVELS[idx].id!]; saveMods(); if (edIdx === idx) toMine();
  showLevels(); start(idx); say('Level ' + (idx + 1) + ' is back to the original.');
};
$('liftOpt').onchange = e => {
  const on = (e.target as HTMLInputElement).checked;
  change(() => { if (on) delete mine.noLift; else mine.noLift = true; });
  say(on ? 'Raise/Lower is available in this level.' : 'Raise/Lower is turned off in this level.');
};
$('tipIn').oninput = e => { const v = (e.target as HTMLInputElement).value.trim(); if (v) mine.tip = v; else delete mine.tip; saveMine(); };
let clearArm = 0;
$('clearBtn').onclick = () => {
  const b = $('clearBtn');
  if (performance.now() - clearArm > 3000) { clearArm = performance.now(); b.textContent = 'Click again to clear'; setTimeout(() => { b.textContent = 'Clear board'; }, 3000); return; }
  change(() => { mine = BLANK(); }); b.textContent = 'Clear board'; clearArm = 0; say('Board cleared. Undo brings it back.');
};
/** n: the number of the game level this is an edit of, so the link says which level it's meant to replace */
function shareLink(L: LevelV1, n?: number): string {
  /* links point at this page itself, wherever it is served from */
  const base = location.origin + location.pathname;
  try { return base + '#l=' + encodeLevel(L) + (n ? '&n=' + n : ''); } catch { return ''; }
}
$('copyBtn').onclick = async () => {
  const t = $<HTMLInputElement>('shareUrl'); t.select();
  try { await navigator.clipboard.writeText(t.value); say('Link copied.'); } catch { say('Select the link and copy it yourself.', true); }
};
if (!navigator.share) { $('shareBtn').hidden = true; $('copyBtn').style.gridColumn = '1 / -1'; }
$('shareBtn').onclick = () => { navigator.share?.({ title: 'Lifter Bot level', url: $<HTMLInputElement>('shareUrl').value }).catch(() => {}); };
/** a level from a link, a bare level code or level text (JSON, v1 or v2), checked that the game can play it */
function parseLevel(text: string): LevelV1 {
  const code = codeFrom(text);
  let L: LevelV1 | Level;
  if (code) L = decodeLevel(code);
  else {
    L = JSON.parse(text);
    if (!L || typeof L !== 'object' || !Array.isArray(L.bot) || !L.cells || typeof L.cells !== 'object') throw new Error('bad');
    if (L.v === 2) L = toV1(L as Level);
  }
  const v1 = L as LevelV1, w = v1.w ?? N, h = v1.h ?? N;
  if (!(w > 0 && h > 0 && w <= MAXSIZE && h <= MAXSIZE)) throw new Error('bad');
  delete v1.id; delete v1.best; delete v1.solution; // ids belong to the game's levels; a copy is a new level
  v1.ramps ||= []; v1.pads ||= [];
  new Game(toV2(v1)); // throws if the game can't make sense of it
  return v1;
}
$('loadBtn').onclick = () => {
  let L: LevelV1;
  try { L = parseLevel($<HTMLInputElement>('pasteIn').value); } catch { say("That isn't a level link or level text the game can read", true); return; }
  change(() => { mine = L; });
  $<HTMLInputElement>('pasteIn').value = '';
  say('Level loaded. Undo brings your previous one back.');
};
/* a shared link (#l=…) opens that level to play; Edit a copy makes it My level (the old one stays in undo) */
let shared: LevelV1 | null = null, sharedN = 0;
function playShared(L: LevelV1): void {
  setMode('shared');
  const L2 = toV2(L);
  testLevel = L2;
  game = new Game(L2); view.load(game); won = false; queued = null; busy = false;
  if (L.yaw != null) view.setYaw(L.yaw, true);
  $('tip').textContent = L2.tip || ''; $('tip').classList.remove('bad');
  $('lift').style.visibility = game.noLift ? 'hidden' : '';
  hud();
}
$('copyShared').onclick = () => {
  if (!shared) return;
  toMine();
  edHist.push(JSON.stringify(mine));
  mine = JSON.parse(JSON.stringify(shared));
  openEditor();
  say('This is now your level. Undo brings your previous one back.');
};
function openLink(): boolean {
  const code = codeFrom(location.hash);
  if (!code) return false;
  try { shared = parseLevel(code); } catch { return false; }
  sharedN = +(location.hash.match(/[#&]n=(\d+)/)?.[1] || 0);
  try { const s = solutionFrom(location.hash); sharedSol = s ? decodeSolution(s) : null; parseSolution(sharedSol || ''); } catch { sharedSol = null; }
  $('watchSol').hidden = !sharedSol; watchLabel(false);
  playShared(shared);
  return true;
}
/* a link can carry a solution (&s=…): Watch solution plays it from the start; pressed again, it stops */
function watchLabel(stop: boolean): void { $('watchSol').innerHTML = stop ? 'Stop' : '<span class="lg">Watch solution</span><span class="sm">Solution</span>'; }
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
$('watchSol').onclick = async () => {
  if (!shared || !sharedSol) return;
  if (replaying) { setReplaying(false); return; }
  playShared(shared);
  const run = ++replayRun;
  setReplaying(true); watchLabel(true);
  await sleep(300);
  // a run of the same drive or turn flows as one movement, as when the key is held: speed up, cruise, slow down
  const acts = parseSolution(sharedSol), flows = (a: Action) => a === 'fwd' || a === 'back' || a === 'left' || a === 'right';
  for (let i = 0; i < acts.length; i++) {
    const a = acts[i];
    if (!replaying || won || run !== replayRun) break;
    const after = flows(a) && acts[i + 1] === a, before = flows(a) && acts[i - 1] === a;
    await act(a, true, before ? (after ? 'lin' : 'out') : after ? 'in' : 'inout');
    while (busy) await sleep(20);
  }
  if (run === replayRun && replaying) { setReplaying(false); watchLabel(false); }
};
/* after a win: a link to this level with the moves just played */
const solUrl = (): string => {
  let url = '';
  try { url = shareLink(toV1(game.level), mode === 'play' && !testLevel ? repoNum(idx) : undefined) + '&s=' + encodeSolution(game.actions.map(a => ACODE[a]).join('')); } catch { /* not encodable */ }
  if (!url) say("This level can't be put in a link", true);
  return url;
};
const copySol = async (url: string): Promise<void> => { try { await navigator.clipboard.writeText(url); say('Link with your solution copied.'); } catch { prompt('Copy this link', url); } };
$('solLink').onclick = () => {
  const url = solUrl(); if (!url) return;
  if (navigator.share) { navigator.share({ title: 'Lifter Bot solution', url }).catch(() => {}); return; }
  copySol(url);
};
/* the copy icon beside it: always the clipboard (the share sheet doesn't always work, e.g. in Firefox) */
$('solCopy').onclick = () => { const url = solUrl(); if (url) copySol(url); };
addEventListener('hashchange', () => { openLink(); });

/* clicking the board in the editor: a click places (right-click erases); with the Floor tool, a drag paints */
let edPress: { x: number; y: number; btn: number; moved: boolean } | null = null;
let paint: { add: boolean; cells: Set<string> } | null = null;
const toolHit = (e: PointerEvent): Hit | null => view.pick(e.clientX, e.clientY, tool === 'floor');
stage.addEventListener('pointerdown', e => {
  if (mode !== 'edit' || (e.target as Element).closest('button')) return;
  edPress = { x: e.clientX, y: e.clientY, btn: e.button, moved: false };
  if (tool === 'floor' && e.button === 0 && !e.shiftKey) {
    const c = toolHit(e); if (!c) return;
    paint = { add: !game.inb(c.x, c.y), cells: new Set([c.x + ',' + c.y]) };
    view.setPaint(paint.cells, paint.add);
  }
});
stage.addEventListener('pointermove', e => {
  if (mode !== 'edit') return;
  if (edPress && Math.hypot(e.clientX - edPress.x, e.clientY - edPress.y) > 6) edPress.moved = true;
  const c = toolHit(e), tg = c && target(mine, tool, c, false);
  if (paint && c && paint.add !== game.inb(c.x, c.y) && !paint.cells.has(c.x + ',' + c.y)) { paint.cells.add(c.x + ',' + c.y); view.setPaint(paint.cells, paint.add); }
  /* red where the click would take something away: no target, or the floor tool over an existing floor tile */
  if (e.pointerType === 'mouse') { lastHover = { c, tg }; showHover(); }
});
/** the editor's hover mark for the cell under the mouse; a ramp shows both its cells, facing the way it would go */
let lastHover: { c: Hit | null; tg: Hit | null } = { c: null, tg: null };
function showHover(): void {
  const { c, tg } = lastHover;
  let dir: number | null = DIRTOOLS.includes(tool) ? edDir : null, bad = (!tg && !!c) || (tool === 'floor' && !!c && game.inb(c.x, c.y)), c2: { x: number; y: number } | null = null;
  if (tool === 'ramp' && tg) {
    // over an existing ramp: mark that ramp's own two cells (a click turns it)
    const E = (mine.ramps || []).find(([x, y, d]) => (x === tg.x && y === tg.y) || (x + DX[d] === tg.x && y + DY[d] === tg.y));
    if (E) { view.setHover({ x: E[0], y: E[1] }, null, false, { x: E[0] + DX[E[2]], y: E[1] + DY[E[2]] }); return; }
    const T: LevelV1 = JSON.parse(JSON.stringify(mine)), r = applyTool(T, 'ramp', edDir, tg.x, tg.y, false);
    const R = (T.ramps || []).find(([x, y, d]) => (x === tg.x && y === tg.y) || (x + DX[d] === tg.x && y + DY[d] === tg.y));
    if (r.err || !R) bad = true;
    else { dir = R[2]; c2 = { x: R[0] + DX[R[2]], y: R[1] + DY[R[2]] }; view.setHover({ x: R[0], y: R[1] }, dir, false, c2); return; }
  }
  view.setHover(tg, dir, bad, c2);
}
/* mouse wheel in the editor: turns the facing of tools that have one, or (floor tool) turns the view a quarter */
{
  let acc = 0, lastT = 0;
  stage.addEventListener('wheel', e => {
    if (mode !== 'edit' || !(DIRTOOLS.includes(tool) || tool === 'floor')) return;
    e.preventDefault();
    const now = performance.now(); if (now - lastT > 300) acc = 0;
    acc += e.deltaMode ? e.deltaY * 40 : e.deltaY; lastT = now;
    if (Math.abs(acc) < 50) return;
    const d = acc > 0 ? 1 : -1; acc = 0;
    if (tool === 'floor') view.snapView(d); else setDir(edDir + d);
  }, { passive: false });
}
stage.addEventListener('pointerup', e => {
  if (mode !== 'edit' || !edPress) return;
  const p = edPress; edPress = null;
  if (paint) {
    const pt = paint; paint = null; view.setPaint([], true);
    if (pt.cells.size > 1 || p.moved) {
      let kept = 0;
      change(() => { const r = paintFloor(mine, pt.add, pt.cells); kept = r.kept; return r.err; });
      if (kept) say(kept + (kept > 1 ? ' tiles were' : ' tile was') + ' kept because something sits on ' + (kept > 1 ? 'them' : 'it'), true);
      return;
    }
  }
  if (p.moved) return; // a drag turned the view
  const erase = p.btn === 2, c = toolHit(e), tg = target(mine, tool, c, erase);
  if (!c || !tg) return;
  const useLayer = (erase || tool === 'erase' || tool === 'colour' || tool === 'rugged' || tool === 'spin') && c.side ? c.layer : undefined;
  change(() => {
    const r = applyTool(mine, tool, edDir, tg.x, tg.y, erase, useLayer);
    if (r.dir != null) setDir(r.dir);
    if (r.note) setTimeout(() => say(r.note!));
    return r.err;
  }, [tg.x, tg.y]);
});
stage.addEventListener('pointerleave', () => { lastHover = { c: null, tg: null }; if (mode === 'edit') view.setHover(null, null); });
stage.addEventListener('pointercancel', () => { paint = null; edPress = null; view.setPaint([], true); });
stage.addEventListener('contextmenu', e => { if (mode === 'edit') e.preventDefault(); });
window.__lb = { view, get game() { return game; }, start, act, playLevel, usePalette, LOOK, openEditor, playMine, get mine() { return mine; } };
applyOrder(true); showMineBtn();
if (!openLink()) {
  const q = new URLSearchParams(location.search).get('level');
  if (q || !restorePlay()) start(Math.max(0, +(q || 1) - 1));
}
// the old prototype was an installable app with a service worker (since removed): unregister any that's left and drop its caches
if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistrations().then(rs => rs.forEach(r => r.unregister())).catch(() => {});
if ('caches' in window) caches.keys().then(ks => ks.forEach(k => caches.delete(k))).catch(() => {});
