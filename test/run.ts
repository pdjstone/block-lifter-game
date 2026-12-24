// npm test (node test/run.ts) — checks the game core against the prototype's own rules (prototype/index.html), on every level:
// 1. every known solution (test/solutions.json) wins in exactly its move count, in the core and in the prototype;
// 2. random play: thousands of seeded random actions (with undos), comparing the whole state after each one.
import { readFileSync, readdirSync } from 'node:fs';
import { Game, parseSolution, type Action, type Level, type State } from '../src/core/rules.ts';
import { toV1 } from '../src/core/format.ts';
import { loadPrototype, type ProtoState } from './prototype.ts';

interface Known { file: string; best?: number; solutions: { moves: number; solution: string; source: string; proven: boolean }[] }

const proto = loadPrototype();
const levelDir = new URL('../levels/', import.meta.url);
const testDir = new URL('levels/', import.meta.url); // small levels for rules that no game level uses yet (rugged boxes)
const levels = [
  ...readdirSync(levelDir).filter(f => /^level-\d+\.json$/.test(f)).sort()
    .map(f => ({ file: f, L: JSON.parse(readFileSync(new URL(f, levelDir), 'utf8')) as Level & { id: string } })),
  ...readdirSync(testDir).filter(f => f.endsWith('.json')).sort()
    .map(f => ({ file: 'test-' + f, L: JSON.parse(readFileSync(new URL(f, testDir), 'utf8')) as Level & { id: string } })),
];
const solutions: Record<string, Known> = JSON.parse(readFileSync(new URL('solutions.json', import.meta.url), 'utf8'));
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

let fails = 0;
const fail = (...m: unknown[]) => { fails++; console.log('FAIL', ...m); };

// the same state in both, ignoring the core's crate ids (the prototype has none), false/null for "not holding" and
// fixed ramp halves (the core keeps them in the stacks, the prototype in a list of its own)
const fixed = (t: unknown) => typeof t === 'string' && t !== 'w';
const norm = (S: State | ProtoState) => JSON.stringify({ ...S, held: S.held || null, g: (S.g as unknown[][][]).map(r => r.map(st => st.filter(t => !fixed(t)))) },
  (k, v) => (k === 'id' ? undefined : v));

for (const { file, L } of levels) {
  const name = file.replace('.json', '');
  // 1. known solutions
  const known = solutions[L.id];
  const all = [...(known ? known.solutions : [])];
  if (L.solution) all.unshift({ moves: L.best!, solution: L.solution, source: 'level file', proven: false });
  for (const s of all) {
    const G = new Game(L);
    proto.load(toV1(L));
    let ok = true, protoMoves = 0;
    for (const a of parseSolution(s.solution)) {
      const r = G.do(a), held = proto.S.held, pr = proto.act(a);
      if (!pr && proto.countsAsMove(a, held)) protoMoves++;
      if (!r.ok || pr) { fail(name, s.source, 'refused', a, r.ok ? '' : r.why, pr && pr.why); ok = false; break; }
    }
    if (!ok) continue;
    if (!G.won) fail(name, s.source, 'not won at the end');
    if (!proto.won()) fail(name, s.source, 'prototype: not won at the end');
    if (G.state.moves !== s.moves) fail(name, s.source, 'moves', G.state.moves, 'expected', s.moves);
    if (protoMoves !== s.moves) fail(name, s.source, 'prototype moves', protoMoves, 'expected', s.moves);
    if (s.proven && L.best !== s.moves) fail(name, 'level best', L.best, 'but the fewest possible is', s.moves);
    if (L.best && s.moves < L.best) fail(name, 'level best', L.best, 'but a', s.moves, 'move solution exists');
  }

  // 2. random play
  let seed = 12345 + [...L.id].reduce((a, c) => a * 31 + c.charCodeAt(0), 0) >>> 0;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const ACTS: Action[] = ['fwd', 'fwd', 'fwd', 'back', 'left', 'right', 'grab', 'grab', 'lift', 'raise', 'lower'];
  let steps = 0, refused = 0, wins = 0;
  // half the walks start partway along a known solution, so they explore the later, harder positions too
  const sols = all.map(s => parseSolution(s.solution));
  for (let walk = 0; walk < 120; walk++) {
    const G = new Game(L);
    proto.load(toV1(L));
    const protoHist: ProtoState[] = [];
    if (sols.length && walk % 2) {
      const sol = sols[walk % sols.length], n = Math.floor(rnd() * sol.length);
      for (const a of sol.slice(0, n)) { G.do(a); protoHist.push(clone(proto.S)); const held = proto.S.held; proto.act(a); if (proto.countsAsMove(a, held)) proto.S.moves++; }
    }
    if (norm(G.state) !== norm(proto.S)) { fail(name, 'start state differs'); break; }
    for (let i = 0; i < 400; i++) {
      if (rnd() < 0.05 && G.history.length) { // undo
        G.undo();
        proto.S = protoHist.pop()!;
      } else {
        const a = ACTS[Math.floor(rnd() * ACTS.length)];
        const before = clone(proto.S), held = proto.S.held;
        const r = G.do(a), pr = proto.act(a);
        if (pr) proto.S = before; else { protoHist.push(before); if (proto.countsAsMove(a, held)) proto.S.moves++; }
        if (!!r.ok === !!pr) { fail(name, 'walk', walk, 'step', i, a, 'core', r.ok ? 'ok' : r.why, 'prototype', pr ? pr.why : 'ok'); break; }
        if (!r.ok) refused++;
        steps++;
      }
      if (norm(G.state) !== norm(proto.S)) { fail(name, 'walk', walk, 'step', i, 'states differ'); break; }
      if (G.won !== proto.won()) { fail(name, 'walk', walk, 'won differs'); break; }
      if (G.won) wins++;
    }
  }
  console.log(`${name}  ${steps} random actions (${refused} refused)  solutions: ${all.length ? all.map(s => s.moves + (s.proven ? ' proven' : '')).join(', ') : 'none'}  level best ${L.best ?? '-'}`);
}
// rugged boxes: the test levels' solutions drop a blue box from a wall, and off the side of a ramp; a plain box
// there can't be put down
for (const [id, cell] of [['t-rugged', '3,1'], ['t-rugged-ramp', '3,1']]) {
  const R = levels.find(l => l.L.id === id)!.L, plain = clone(R);
  plain.cells[cell] = ['w', 'c1'];
  const G = new Game(plain); proto.load(toV1(plain));
  let refusedCore = false, refusedProto = false;
  for (const a of parseSolution(R.solution!)) { if (!G.do(a).ok) refusedCore = true; if (proto.act(a)) refusedProto = true; if (refusedCore || refusedProto) break; }
  if (!refusedCore || !refusedProto) fail(id, 'a plain box was dropped from a height', 'core', refusedCore, 'prototype', refusedProto);
}
console.log(fails ? `\n${fails} failures` : '\nAll checks passed.');
process.exit(fails ? 1 : 0);
