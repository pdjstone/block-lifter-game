// node test/solve.ts <level.json> [w=1] [seconds=90]
// Runs the prototype's own solver on a level and prints {cost, solution:"FBLRG…"} (w=1 exact, w=3 quick).
// Used to make test/solutions.json.
import { readFileSync } from 'node:fs';
import { ACODE } from '../src/core/rules.ts';
import { loadPrototype } from './prototype.ts';
import { toV1, toV2 } from '../src/core/format.ts';

const [file, w = '1', secs = '90'] = process.argv.slice(2);
const proto = loadPrototype();
setTimeout(() => { console.log(JSON.stringify({ timeout: true })); process.exit(0); }, +secs * 1000);
proto.solve(toV1(toV2(JSON.parse(readFileSync(file, 'utf8')))), +w, r => {
  console.log(JSON.stringify({ cost: r.cost, msg: r.msg, solution: r.solution && r.solution.map(a => ACODE[a]).join('') }));
  process.exit(0);
});
